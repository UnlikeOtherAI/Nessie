import { z } from 'zod';
/** Immutable server-only mail authority, never accepted through generic card_post. */
export declare const MailComposeCardRecordSchema: z.ZodEffects<z.ZodObject<{
    source: z.ZodEnum<["gmail", "mailbox"]>;
    accountId: z.ZodString;
    folder: z.ZodOptional<z.ZodString>;
    threadId: z.ZodOptional<z.ZodString>;
    inReplyTo: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    inReplyToUid: z.ZodOptional<z.ZodNumber>;
    uidValidity: z.ZodOptional<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    accountId: string;
    source: "mailbox" | "gmail";
    threadId?: string | undefined;
    folder?: string | undefined;
    inReplyTo?: string | undefined;
    inReplyToUid?: number | undefined;
    uidValidity?: number | undefined;
}, {
    accountId: string;
    source: "mailbox" | "gmail";
    threadId?: string | undefined;
    folder?: string | undefined;
    inReplyTo?: string | undefined;
    inReplyToUid?: number | undefined;
    uidValidity?: number | undefined;
}>, {
    accountId: string;
    source: "mailbox" | "gmail";
    threadId?: string | undefined;
    folder?: string | undefined;
    inReplyTo?: string | undefined;
    inReplyToUid?: number | undefined;
    uidValidity?: number | undefined;
}, {
    accountId: string;
    source: "mailbox" | "gmail";
    threadId?: string | undefined;
    folder?: string | undefined;
    inReplyTo?: string | undefined;
    inReplyToUid?: number | undefined;
    uidValidity?: number | undefined;
}>;
export type MailComposeCardRecord = z.infer<typeof MailComposeCardRecordSchema>;
