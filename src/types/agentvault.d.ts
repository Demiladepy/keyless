// Minimal types for @agentvault/playwright, written from docs.agentvault.io/sdk/api-reference.
// The package is installed from https://app.agentvault.io/sdk/agentvault-playwright.tgz (not on npm).
declare module "@agentvault/playwright" {
  export class SelfAgentPayError extends Error {
    code?: string;
    retryAfterSeconds?: number;
  }
  export type PageObservation = {
    passwordField?: boolean;
    identifierField?: boolean;
    contactField?: boolean;
    codeSent?: boolean;
    error?: boolean;
    rateLimited?: boolean;
    signInPrompt?: boolean;
    accountControl?: boolean;
    reason?: string;
    errorText?: string[];
    errorTextWithheld?: boolean;
    inconclusive?: boolean;
  };
  export type FillOptions = { amount?: number; currency?: string; timeout?: number };
  export interface SdkLocator {
    count(): Promise<number>;
    waitFor(o?: { state?: string; timeout?: number }): Promise<void>;
  }
  export interface SdkPage {
    readonly id: string;
    goto(url: string, o?: { waitUntil?: string; timeout?: number }): Promise<{ url: string; sameDocument?: boolean }>;
    waitForSelector(sel: string, o?: { state?: string; timeout?: number }): Promise<unknown>;
    waitForLoadState(state?: string): Promise<void>;
    fill(sel: string, value: string, o?: FillOptions): Promise<unknown>;
    type(sel: string, text: string, o?: FillOptions): Promise<unknown>;
    click(sel: string, o?: { timeout?: number; force?: boolean }): Promise<unknown>;
    press(sel: string, key: string): Promise<unknown>;
    snapshot(o?: { depth?: number; cursor?: number }): Promise<string>;
    screenshot(o?: { path?: string; fullPage?: boolean; timeout?: number }): Promise<Uint8Array>;
    observe(): Promise<PageObservation>;
    detectChallenge(): Promise<{ detected: boolean; type?: string; [k: string]: unknown }>;
    requestChallengeHandoff(o?: { reason?: string }): Promise<unknown>;
    locator(sel: string): SdkLocator;
    close(): Promise<void>;
  }
  export interface SdkBrowser {
    newPage(): Promise<SdkPage>;
    close(): Promise<void>;
    outcome(): Promise<unknown>;
  }
  export const chromium: {
    launch(o?: { apiKey?: string; proxyUrl?: string; tunnel?: boolean; residentialEgress?: boolean; actionTimeoutMs?: number; resume?: boolean; strictApproval?: boolean }): Promise<SdkBrowser>;
  };
}
