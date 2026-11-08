import * as Effect from 'effect/Effect'
import * as Queue from 'effect/Queue'
import * as Stream from 'effect/Stream'
import * as Logger from 'effect/Logger'
import * as Cause from 'effect/Cause'
import { RpcGroup, RpcSchema, RpcSerialization, RpcServer } from 'effect/rpc'
import type * as Rpc from 'effect/rpc/Rpc'
import type * as Headers from 'effect/http/Headers'
import { ExecutorT3Descriptors, type ExecutorT3Descriptor, type ExecutorT3Method } from '@nessie/executor-protocol/t3-session'
import { TerminalOutputProtocol } from '@nessie/t3-session-source/engine'
import { T3GatewayTransportError, T3_OPERATION_ID_HEADER, type T3GatewayBinding,
  type T3StreamRequest } from './contracts.js'
import { dispatchT3Finite, dispatchT3Stream, isT3StreamRequest, prepareT3RpcRequest } from './dispatch.js'
import { T3SocketWire } from './socket-wire.js'

// This union contains only the reviewed generated allowlist. Never serve WsRpcGroup.
export const T3GatewayRpcGroup = RpcGroup.make(...Object.values(ExecutorT3Descriptors))
type AllowedRpc = ExecutorT3Descriptor<ExecutorT3Method>

const handlers = (binding: T3GatewayBinding, wire: T3SocketWire): RpcGroup.HandlersFrom<AllowedRpc> => {
  const mapped = Object.fromEntries(Object.entries(ExecutorT3Descriptors).map(([tag, descriptor]) => {
    const method = descriptor._tag
    const run = (input: unknown, options: { headers: Headers.Headers; requestId: string | number }) => {
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, binding.invalidated, wire.controller.signal])
      const release = Effect.sync(() => { controller.abort(); wire.finishRequest(options.requestId) })
      const failed = () => { wire.close(1013); return new T3GatewayTransportError('unavailable') }
      const prepared = Effect.tryPromise({
        try: () => prepareT3RpcRequest(binding, method, input, options.headers[T3_OPERATION_ID_HEADER], signal),
        catch: failed,
      }).pipe(Effect.orDie)
      if (RpcSchema.isStreamSchema(descriptor.successSchema)) {
        return Stream.unwrap(prepared.pipe(Effect.map(request => {
          if (!isT3StreamRequest(request)) throw new T3GatewayTransportError('invalid_request')
          return brokerStream(binding, request, controller, signal).pipe(
            Stream.catchDefect(() => Stream.die(failed())),
            Stream.flatMap(reply => reply.kind === 'error' ? Stream.fail(reply.error) : Stream.succeed(reply.result)),
          )
        }))).pipe(Stream.ensuring(release), Stream.catchDefect(() => Stream.die(failed())))
      }
      return prepared.pipe(Effect.flatMap(request => {
        if (isT3StreamRequest(request)) return Effect.die(new T3GatewayTransportError('invalid_request'))
        return Effect.tryPromise({ try: () => dispatchT3Finite(binding, request, signal), catch: failed }).pipe(
          Effect.orDie,
          Effect.flatMap(reply => reply.kind === 'error' ? Effect.fail(reply.error) : Effect.succeed(reply.result)),
        )
      }), Effect.ensuring(release))
    }
    return [tag, run]
  }))
  // Object.fromEntries erases the correlated key/value relation. Every key comes
  // from its original descriptor; request/reply unions validate again at dispatch.
  return mapped as RpcGroup.HandlersFrom<AllowedRpc>
}

const brokerStream = (
  binding: T3GatewayBinding, request: T3StreamRequest, controller: AbortController, signal: AbortSignal,
) => Stream.fromPull(Effect.gen(function* () {
  const iterator = yield* Effect.acquireRelease(
    Effect.sync(() => dispatchT3Stream(binding, request, signal)),
    iterator => Effect.promise(async () => { controller.abort(); await iterator.return(undefined) }),
  )
  return Effect.tryPromise({
    try: async pullSignal => {
      const abort = () => controller.abort()
      pullSignal.addEventListener('abort', abort, { once: true })
      try { return await iterator.next() } finally { pullSignal.removeEventListener('abort', abort) }
    },
    catch: () => new T3GatewayTransportError('unavailable'),
  }).pipe(Effect.orDie, Effect.flatMap(item => item.done ? Cause.done() : Effect.succeed([item.value] as const)))
}))

/** Runs the actual Effect protocol. Closing a wait does not dispatch a stop command. */
export const serveT3RpcSocket = (wire: T3SocketWire, binding: T3GatewayBinding): Promise<void> => {
  const abort = () => wire.close(1013)
  binding.invalidated.addEventListener('abort', abort, { once: true })
  if (binding.invalidated.aborted) abort()
  const program = Effect.gen(function* () {
    const protocol = yield* RpcServer.Protocol.make(write => Effect.gen(function* () {
      yield* Stream.fromAsyncIterable(wire.messages(), () => new T3GatewayTransportError('closed')).pipe(
        Stream.runForEach(message => write(0, message)),
        closeInputOnFailure(wire), Effect.forkScoped,
      )
      return {
        disconnects: yield* Queue.bounded<number>(1),
        send: (_clientId: number, response: Parameters<T3SocketWire['send']>[0]) =>
          Effect.promise(() => wire.send(response)),
        end: () => Effect.sync(() => wire.close()),
        clientIds: Effect.sync(() => new Set(wire.controller.signal.aborted ? [] : [0])),
        initialMessage: Effect.succeedNone,
        supportsAck: true, supportsTransferables: false, supportsSpanPropagation: false,
        supportsNotifications: true, codecFor: RpcSerialization.json.codecFor,
      }
    }))
    // Match the wire's admitted-request cap so long-lived subscriptions cannot
    // occupy every permit while a finite request silently waits in another queue.
    yield* RpcServer.make(T3GatewayRpcGroup, { disableTracing: true, disableFatalDefects: true, concurrency: 64 }).pipe(
      Effect.provide(T3GatewayRpcGroup.toLayer(handlers(binding, wire))),
      Effect.provideService(RpcServer.Protocol, TerminalOutputProtocol.withOutputWindow(protocol)),
    )
  }).pipe(Effect.scoped, Effect.provide(Logger.layer([])))
  return Effect.runPromise(program, { signal: wire.controller.signal }).then(() => undefined, () => {
    if (!wire.controller.signal.aborted) wire.close(1013)
  }).finally(() => {
    binding.invalidated.removeEventListener('abort', abort)
    wire.close()
    return binding.close()
  })
}

// Malformed frames or an exhausted input budget must end the socket, not leave
// a healthy-looking public connection after its receive loop has failed.
const closeInputOnFailure = (wire: T3SocketWire) => <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.catchCause(() => Effect.sync(() => wire.close(1013))))

/** Type export for tool adapters: the source input/success/failure relation stays intact. */
export type T3GatewayRpcHandler<M extends ExecutorT3Method> = Rpc.ToHandlerFn<ExecutorT3Descriptor<M>>
