// Deliver the brief: sign in to the user's account on a regular website through Agent Vault
// and publish it there. The agent fills tokens (av_...), Vault types the real values.
//
// Agent Vault closes every read channel after the first token fill (screenshots go black,
// snapshots are refused). So the agent orients BEFORE signing in, and after it only acts
// and checks outcomes with observe() and digit-free selectors.
import { readFileSync, existsSync } from "node:fs";
import { browser, call, report, GatewayRefusal } from "./gateway.js";

export type SiteAdapter = {
  name: string;
  loginUrl: string;
  identifier: { selector: string; token: "email" | "username" };
  twoStepLogin?: boolean; // email first, password on the next screen
  continueSelector?: string; // the button between the two steps
  password: { selector: string };
  submitSelector: string;
  signedInSelector?: string; // digit-free CSS that only exists when signed in
  newPostUrl: string;
  titleSelector?: string;
  bodySelector: string;
  beforePublish?: string[]; // optional clicks before publishing (e.g. choose the blog); best-effort
  publishSelector: string;
  publishedSelector?: string; // digit-free CSS/text that confirms the post went live
  verified: boolean; // set true once you have run it end to end
};

export function loadSite(name: string): SiteAdapter {
  const file = `config/sites/${name}.json`;
  if (!existsSync(file)) throw new Error(`No site adapter at ${file}. Copy config/sites/_template.json.`);
  return JSON.parse(readFileSync(file, "utf8"));
}

export async function publish(site: SiteAdapter, title: string, body: string) {
  const cat = await call<any>(`/api/catalog?url=${encodeURIComponent(site.loginUrl)}`);
  const login = cat.logins?.[0];
  if (!login) {
    const hint = cat.relatedLogins?.length ? ` A login exists on ${cat.relatedLogins.map((l: any) => l.website).join(", ")}.` : "";
    throw new Error(`No Agent Vault login for ${new URL(site.loginUrl).host}.${hint} Add one on the dashboard's Logins page and give the API key access.`);
  }
  const idToken: string | undefined = login.tokens[site.identifier.token] ?? (site.identifier.token === "email" ? undefined : login.tokens.email);
  if (!idToken) throw new Error(`The ${site.name} login has no ${site.identifier.token} on file. Add it on the Logins page.`);
  await report(`Signing in to ${site.name} through Agent Vault (the agent holds ${idToken} and ${login.tokens.password}, never the real values)`);

  const s = await browser.open(site.loginUrl);
  try {
    await browser.wait(s, site.identifier.selector);
    await browser.fill(s, site.identifier.selector, idToken, { rail: "vault-login" });
    if (site.twoStepLogin) {
      if (site.continueSelector) await browser.click(s, site.continueSelector);
      else await browser.press(s, site.identifier.selector, "Enter");
    }
    await browser.wait(s, site.password.selector);
    await browser.fill(s, site.password.selector, login.tokens.password, { rail: "vault-login" });
    await browser.click(s, site.submitSelector);

    // A second factor the agent cannot answer goes to the account holder, on the live page.
    const ch = await browser.challenge(s).catch(() => undefined);
    if (ch?.detected) {
      await report(`Sign-in needs the account holder (${ch.type}); handing the live page over in Agent Vault`);
      await browser.handoff(s);
    }

    let signedIn = site.signedInSelector ? await browser.wait(s, site.signedInSelector, 30000).then(() => true, () => false) : false;
    if (!signedIn) signedIn = !!(await browser.observe(s).catch(() => undefined))?.accountControl;
    if (!signedIn) throw new Error(`Could not confirm the sign-in to ${site.name}. Check the Agent Vault activity log.`);
    await report(`Signed in to ${site.name}`);

    await browser.goto(s, site.newPostUrl);
    if (site.titleSelector) {
      await browser.wait(s, site.titleSelector);
      await browser.fill(s, site.titleSelector, title);
    }
    await browser.wait(s, site.bodySelector);
    await browser.fill(s, site.bodySelector, body);
    for (const sel of site.beforePublish ?? []) {
      await browser.click(s, sel).catch(() => report(`Optional step skipped on ${site.name}: ${sel}`));
    }
    await browser.click(s, site.publishSelector);
    const published = site.publishedSelector ? await browser.wait(s, site.publishedSelector, 30000).then(() => true, () => false) : true;
    await report(published ? `Published the brief on ${site.name}` : `Clicked publish on ${site.name}; could not confirm it went live`);
    return { published };
  } catch (e) {
    if (e instanceof GatewayRefusal) await report(`Publishing stopped: ${e.message}`, e.body, "error");
    throw e;
  } finally {
    await browser.close(s).catch(() => {});
  }
}
