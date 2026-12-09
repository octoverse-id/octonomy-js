/**
 * The setup every README and docs/guide.md snippet shares (ENG-53): a
 * configured client and the values a snippet acts on, in scope as globals.
 * scripts/check-docs.ts type-checks each snippet with them, against the
 * built package. A snippet that makes its own client still may.
 */
declare const client: import("@octoverse-id/octonomy").Octonomy;
declare const tagId: string;
declare const vocabularyId: string;
declare const aliasId: string;
/** An incoming webhook delivery, as a Web `Request`. */
declare const request: Request;
