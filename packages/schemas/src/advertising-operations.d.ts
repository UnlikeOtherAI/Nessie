export type AdvertisingOperation = {
    name: string;
    scope: 'both' | 'workspace' | 'project';
    write: boolean;
};
export declare const ADVERTISING_OPERATIONS: readonly AdvertisingOperation[];
export declare const advertisingOperation: (name: string) => AdvertisingOperation | undefined;
export declare const advertisingBudgetSource: {
    readonly amazon: "https://advertising.amazon.com/resources/whats-new/sponsored-ads-daily-budgeting-policy-and-options";
    readonly microsoft: "https://learn.microsoft.com/en-us/advertising/guides/budget-bid-strategies?view=bingads-13";
};
export declare function advertisingPolicySource(platform: unknown, policyId: unknown, sourceUrl: unknown): "https://advertising.amazon.com/resources/whats-new/sponsored-ads-daily-budgeting-policy-and-options" | "https://learn.microsoft.com/en-us/advertising/guides/budget-bid-strategies?view=bingads-13" | null;
export declare const advertisingOperationAllowed: (name: string, policy: unknown) => boolean;
