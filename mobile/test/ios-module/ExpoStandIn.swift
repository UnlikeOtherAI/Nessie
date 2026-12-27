// The part of ExpoModulesCore the app's modules use, so their real source can be type-checked
// without prebuilding the app. Bodies never run.
import UIKit

public protocol AnyDefinition {}
public extension AnyDefinition {
  func runOnQueue(_ queue: DispatchQueue) -> AnyDefinition { self }
}
struct Definition: AnyDefinition {}
public struct ModuleDefinition { init() {} }
public struct ViewDefinition: AnyDefinition { init() {} }

@resultBuilder
public enum ModuleDefinitionBuilder {
  public static func buildExpression(_ expression: AnyDefinition) -> AnyDefinition { expression }
  public static func buildBlock(_ parts: AnyDefinition...) -> ModuleDefinition { ModuleDefinition() }
}

@resultBuilder
public enum ViewDefinitionBuilder {
  public static func buildExpression(_ expression: AnyDefinition) -> AnyDefinition { expression }
  public static func buildBlock(_ parts: AnyDefinition...) -> [AnyDefinition] { parts }
}

public final class Utilities {
  public func currentViewController() -> UIViewController? { nil }
}
public final class AppContext {
  public var utilities: Utilities?
}

public protocol AnyModule: AnyObject {
  @ModuleDefinitionBuilder func definition() -> ModuleDefinition
}
open class BaseModule {
  public private(set) weak var appContext: AppContext?
  public required init(appContext: AppContext) { self.appContext = appContext }
  public func sendEvent(_ name: String, _ body: [String: Any?] = [:]) {}
}
public typealias Module = AnyModule & BaseModule

open class BaseExpoAppDelegateSubscriber: UIResponder {
  public override required init() { super.init() }
}
public protocol ExpoAppDelegateSubscriberProtocol: UIApplicationDelegate {}
public typealias ExpoAppDelegateSubscriber = BaseExpoAppDelegateSubscriber & ExpoAppDelegateSubscriberProtocol

open class ExpoView: UIView {
  public private(set) weak var appContext: AppContext?
  public required init(appContext: AppContext? = nil) {
    self.appContext = appContext
    super.init(frame: .zero)
  }
  @available(*, unavailable) public required init?(coder: NSCoder) { nil }
}
public final class EventDispatcher {
  public init() {}
  public func callAsFunction(_ payload: [String: Any] = [:]) {}
}
public final class Promise {
  public func resolve(_ value: Any? = nil) {}
  public func reject(_ code: String, _ description: String) {}
  public func reject(_ error: Error) {}
}
open class Exception: Error {
  public init() {}
  public init(name: String, description: String, code: String? = nil) {}
  open var reason: String { "" }
}

public protocol Record { init() }
@propertyWrapper
public final class Field<Value> {
  public var wrappedValue: Value
  public init(wrappedValue: Value) { self.wrappedValue = wrappedValue }
}
extension Field where Value: ExpressibleByNilLiteral {
  public convenience init() { self.init(wrappedValue: nil) }
}

public func Name(_ name: String) -> AnyDefinition { Definition() }
public func Events(_ names: String...) -> AnyDefinition { Definition() }
public func Constant<R>(_ name: String, get: @escaping () -> R) -> AnyDefinition { Definition() }
public func Constants(_ body: @escaping () -> [String: Any?]) -> AnyDefinition { Definition() }
public func OnCreate(_ body: @escaping () -> Void) -> AnyDefinition { Definition() }
public func OnDestroy(_ body: @escaping () -> Void) -> AnyDefinition { Definition() }
public func OnStartObserving(_ body: @escaping () -> Void) -> AnyDefinition { Definition() }
public func OnStopObserving(_ body: @escaping () -> Void) -> AnyDefinition { Definition() }
public func OnAppEntersForeground(_ body: @escaping () -> Void) -> AnyDefinition { Definition() }
public func OnAppEntersBackground(_ body: @escaping () -> Void) -> AnyDefinition { Definition() }

public func Function<R>(_ name: String, _ body: @escaping () throws -> R) -> AnyDefinition { Definition() }
public func Function<R, A>(_ name: String, _ body: @escaping (A) throws -> R) -> AnyDefinition { Definition() }
public func Function<R, A, B>(_ name: String, _ body: @escaping (A, B) throws -> R) -> AnyDefinition { Definition() }
public func Function<R, A, B, C>(
  _ name: String, _ body: @escaping (A, B, C) throws -> R
) -> AnyDefinition { Definition() }

public struct AsyncFunctionDefinition: AnyDefinition {
  @discardableResult public func runOnQueue(_ queue: DispatchQueue) -> Self { self }
}

public func AsyncFunction<R>(_ name: String, _ body: @escaping () async throws -> R) -> AsyncFunctionDefinition {
  AsyncFunctionDefinition()
}
public func AsyncFunction<R, A>(
  _ name: String, _ body: @escaping (A) async throws -> R
) -> AsyncFunctionDefinition { AsyncFunctionDefinition() }
public func AsyncFunction<R, A, B>(
  _ name: String, _ body: @escaping (A, B) async throws -> R
) -> AsyncFunctionDefinition { AsyncFunctionDefinition() }
public func AsyncFunction<R, A, B, C>(
  _ name: String, _ body: @escaping (A, B, C) async throws -> R
) -> AsyncFunctionDefinition { AsyncFunctionDefinition() }

public func View<V: UIView>(
  _ type: V.Type, @ViewDefinitionBuilder _ parts: @escaping () -> [AnyDefinition]
) -> ViewDefinition { ViewDefinition() }
public func Prop<V: UIView, P>(_ name: String, _ body: @escaping (V, P) -> Void) -> AnyDefinition { Definition() }
