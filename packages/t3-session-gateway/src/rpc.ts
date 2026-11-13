import * as Effect from 'effect/Effect'
import * as Queue from 'effect/Queue'
import * as Stream from 'effect/Stream'
import * as Logger from 'effect/Logger'
import * as Cause from 'effect/Cause'
import { RpcGroup, RpcSchema, RpcSerialization, RpcServer } from 'effect/rpc'
import type * as Rpc from 'effect/rpc/Rpc'
import type * as Headers from 'effect/http/Headers'
import type * as Scope from 'effect/Scope'
import { RpcScopeAuthorization } from '@nessie/t3-session-source/contracts'
import { ExecutorT3Descriptors, type ExecutorT3Descriptor, type ExecutorT3Method } from '@nessie/executor-protocol/t3-session'
import { TerminalOutputProtocol } from '@nessie/t3-session-source/engine'
import { T3GatewayTransportError, T3_OPERATION_ID_HEADER, type T3GatewayBinding,
  type T3StreamRequest } from './contracts.js'
import { dispatchT3Finite, dispatchT3Stream, isT3Method, isT3StreamRequest, prepareT3RpcRequest } from './dispatch.js'
import { T3SocketWire } from './socket-wire.js'

type AllowedRpc = ExecutorT3Descriptor<ExecutorT3Method>
// Keep the named union at invariant RpcGroup boundaries instead of reinferring
// every original schema. This is only the reviewed allowlist, never WsRpcGroup.
export const T3GatewayRpcGroup: RpcGroup.RpcGroup<AllowedRpc> =
  RpcGroup.make<ReadonlyArray<AllowedRpc>>(...Object.values(ExecutorT3Descriptors))
type GatewayHandlers = { readonly [Current in AllowedRpc as Current['_tag']]: Rpc.ToHandlerFn<Current, Scope.Scope> }
type ErasedHandler = (input: never, options: never) => Rpc.WrapperOr<
  Effect.Effect<unknown, unknown, Scope.Scope> | Stream.Stream<unknown, unknown, Scope.Scope>>

const handlers = (binding: T3GatewayBinding, wire: T3SocketWire): GatewayHandlers => {
  const mapped: Partial<GatewayHandlers> = {}
  const add = <M extends ExecutorT3Method>(method: M): void => {
    const descriptor = ExecutorT3Descriptors[method]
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
    // Dynamic invocation erases this one method's payload/result relation.
    // Original request/reply codecs and correlation checks restore it at dispatch.
    const erased: ErasedHandler = run
    mapped[method] = erased as GatewayHandlers[M]
  }
  for (const method of Object.keys(ExecutorT3Descriptors) as ExecutorT3Method[]) add(method)
  // Every original descriptor has been installed, including streaming methods.
  return mapped as GatewayHandlers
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
  const scopeAuthorization = RpcScopeAuthorization.of((effect, options) => Effect.gen(function* () {
    if (!isT3Method(options.rpc._tag)) return yield* Effect.die(new T3GatewayTransportError('invalid_request'))
    const signal = AbortSignal.any([binding.invalidated, wire.controller.signal])
    const current = Effect.tryPromise({
      try: async () => { signal.throwIfAborted(); await binding.current(signal); signal.throwIfAborted() },
      catch: () => { wire.close(1013); return new T3GatewayTransportError('unavailable') },
    }).pipe(Effect.orDie)
    // This is the real canonical credential/runtime lease, not source-app local
    // identity. Each handler still performs input/target/mutation admission in
    // the actual broker; this freshness check cannot grant those permissions.
    yield* current
    const result = yield* effect
    yield* current
    return result
  }))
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
    yield* RpcServer.make<AllowedRpc>(T3GatewayRpcGroup,
      { disableTracing: true, disableFatalDefects: true, concurrency: 64 }).pipe(
      Effect.provide(T3GatewayRpcGroup.toLayer(handlers(binding, wire))),
      Effect.provideService(RpcServer.Protocol, TerminalOutputProtocol.withOutputWindow(protocol)),
    )
  }).pipe(Effect.scoped, Effect.provideService(RpcScopeAuthorization, scopeAuthorization),
    Effect.provide(Logger.layer([])))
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
export type T3GatewayRpcHandler<M extends ExecutorT3Method> = Rpc.ToHandlerFn<ExecutorT3Descriptor<M>, Scope.Scope>
