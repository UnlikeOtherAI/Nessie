/** Billing and product entitlement use the same endpoint-bound human assertion grammar. */
export {
  signUoaProductActor as signBillingActor,
  type UoaProductActorSettings as BillingActorSettings,
} from '@nessie/runtime'
