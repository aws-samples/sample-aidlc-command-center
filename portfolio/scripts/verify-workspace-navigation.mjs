// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Run against the seeded local demo. Only this check's temporary initiative is mutated.
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const base = (process.argv[2] || "http://127.0.0.1:4380").replace(/\/$/, "");
await mkdir("qa", {recursive:true});
const browser = await chromium.launch({channel:"chrome",headless:true});
const page = await browser.newPage({viewport:{width:1700,height:1120},deviceScaleFactor:1});
const checks=[], errors=[];
let temporaryId = null, csrf;
page.on("pageerror",error=>errors.push(error.message));
const get = async path => {
  const response = await page.request.get(base+path);
  expect(response.ok(),path).toBe(true);
  return response.json();
};
const mutate = (method,path,data) => page.request.fetch(base+path,{method,data,headers:{"X-CSRF-Token":csrf}});
const go = async hash => {
  await page.goto(base+"/#"+hash,{waitUntil:"networkidle"});
  await expect(page.getByRole("heading",{name:"This view is unavailable",exact:true})).toHaveCount(0);
};
const capture = name => page.screenshot({path:"qa/"+name+".png",animations:"disabled"});
const sidebar=page.getByRole("complementary",{name:"Workspace navigation"});
const dialog=page.getByRole("dialog");
const fits=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
try {
  const session=await get("/api/session"); csrf=session.csrf;
  const roots=await get("/api/leadership/workspaces"), initial=await get("/api/leadership/initiatives");
  const overview=await get("/api/leadership");
  expect(overview.intents.every(i=>i.demo)).toBe(true);
  const commerce=roots.workspaces.find(w=>w.name==="Commerce platform");
  const original=initial.initiatives.find(g=>g.name==="Customer onboarding");
  const checkout=overview.intents.find(i=>i.title==="Checkout Modernization");
  const payment=overview.intents.find(i=>i.title==="Payment Recovery");
  const catalog=overview.intents.find(i=>i.title==="Catalog Search");
  const imported=overview.intents.find(i=>i.title==="Customer Data Import");
  expect(commerce).toBeTruthy(); expect(original).toBeTruthy();
  await go("view=workspaces");
  await expect(page.getByRole("navigation",{name:"Portfolio page navigation"}).getByRole("link")).toHaveText(["Home","Learnings","Workspaces"]);
  await expect(sidebar.getByRole("link",{name:/All initiatives/})).toBeVisible();
  await sidebar.locator(`[data-workspace-nav="${commerce.id}"]`).click();
  await expect(page.getByRole("heading",{name:commerce.name,exact:true})).toBeVisible();
  await expect(page.locator("[data-intent-row]")).toHaveCount(3);
  await expect(page.getByRole("button",{name:/Link initiative/})).toBeVisible();
  await expect(sidebar.locator(`[data-workspace-nav="${commerce.id}"]`)).toHaveAttribute("aria-current","page");
  await fits(); await capture("workspace-sidebar-intents");
  checks.push("Workspaces contains a persistent sidebar, global destinations, and the existing intent table.");

  await page.getByRole("navigation",{name:"Workspace sections"}).getByRole("link",{name:/Linked initiatives/}).click();
  await expect(page.locator(".initiative-card")).toHaveCount(2);
  await expect(page.locator(".initiative-card").filter({hasText:original.name})).toContainText("1 of 3 intents in this workspace");
  await capture("workspace-linked-initiatives");
  await page.getByRole("link",{name:"Open initiative "+original.name,exact:true}).click();
  await expect(page.getByRole("heading",{name:original.name,exact:true})).toBeVisible();
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await expect(page.locator(".initiative-workspace-scope")).toContainText("all 3 intents across 3 workspaces");
  await expect(sidebar.getByRole("link",{name:/All initiatives/})).toHaveAttribute("aria-current","page");
  await expect(page.getByRole("button",{name:"Manage intents",exact:true})).toBeVisible();
  await capture("initiative-full-detail");
  await page.locator(`[data-initiative-member="${imported.intentId}"]`).getByRole("link",{name:imported.title,exact:true}).click();
  await expect(page.getByRole("heading",{name:imported.title,exact:true})).toBeVisible();
  await page.getByRole("link",{name:"← Back to initiative",exact:true}).click();
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await page.locator(".initiative-workspace-scope").getByRole("link").click();
  await expect(page.getByRole("heading",{name:commerce.name,exact:true})).toBeVisible();
  await sidebar.getByRole("link",{name:/All initiatives/}).click();
  await expect(page.getByRole("heading",{name:"All initiatives",exact:true})).toBeVisible();
  await expect(page.locator(".initiative-card")).toHaveCount(initial.initiatives.length);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("workspace")).toBe(false);
  await capture("all-initiatives");
  checks.push("All initiatives clears workspace scope; full initiative details and member drill-down preserve every workspace and the return path.");

  await go("view=intents&workspace="+commerce.id);
  await page.getByRole("button",{name:/Link initiative/}).click();
  await dialog.getByLabel("Initiative",{exact:true}).selectOption(original.id);
  const checkoutLabel=checkout.title+" · "+commerce.name;
  await expect(dialog.getByRole("checkbox",{name:checkoutLabel,exact:true})).toBeChecked();
  await expect(dialog.getByRole("checkbox",{name:checkoutLabel,exact:true})).toBeDisabled();
  await expect(dialog.getByRole("checkbox",{name:payment.title+" · "+commerce.name,exact:true})).not.toBeChecked();
  await capture("link-initiative");
  await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
  expect((await get("/api/leadership/initiatives/"+original.id)).version).toBe(original.version);
  checks.push("Link initiative distinguishes existing members; cancel makes no membership changes.");

  const name="Navigation QA "+Date.now();
  const created=await mutate("POST","/api/leadership/initiatives",{name,description:"Temporary verification of additive links.",intentIds:[imported.intentId]});
  expect(created.status()).toBe(201); temporaryId=(await created.json()).id;
  await page.getByRole("button",{name:/Link initiative/}).click();
  await dialog.getByLabel("Initiative",{exact:true}).selectOption(temporaryId);
  await dialog.getByRole("checkbox",{name:checkoutLabel,exact:true}).check();
  await dialog.getByRole("checkbox",{name:payment.title+" · "+commerce.name,exact:true}).check();
  await dialog.getByRole("button",{name:"Link 2 intents",exact:true}).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  let saved=await get("/api/leadership/initiatives/"+temporaryId);
  expect(saved.intents.map(i=>i.intentId).sort()).toEqual([imported.intentId,checkout.intentId,payment.intentId].sort());
  expect(saved.description).toBe("Temporary verification of additive links.");
  expect(saved.summary.workspaces).toBe(2);
  await page.reload({waitUntil:"networkidle"});
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await page.getByRole("button",{name:"Manage intents",exact:true}).click();
  await expect(dialog.locator('[data-intent-choice]:checked')).toHaveCount(3);
  await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
  checks.push("Linking persists selected workspace intents while retaining the existing member from another workspace, name, and description; the full editor remains available.");

  await go("view=intents&workspace="+commerce.id);
  await page.getByRole("button",{name:/Link initiative/}).click();
  await dialog.getByLabel("Initiative",{exact:true}).selectOption(temporaryId);
  await expect(dialog.locator('[data-link-intent]:disabled')).toHaveCount(2);
  await dialog.getByRole("checkbox",{name:catalog.title+" · "+commerce.name,exact:true}).check();
  const route="**/api/leadership/initiatives/"+temporaryId;
  await page.route(route,async request=>{
    if(request.request().method()!=="PATCH")return request.continue();
    return request.fulfill({status:409,json:{message:"This initiative changed. Close this form and reopen it to edit the latest version."}});
  });
  await dialog.getByRole("button",{name:"Link 1 intent",exact:true}).click();
  await expect(dialog.getByRole("alert")).toContainText("This initiative changed");
  await expect(dialog.getByRole("checkbox",{name:catalog.title+" · "+commerce.name,exact:true})).toBeChecked();
  await page.unroute(route);
  await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
  expect((await get("/api/leadership/initiatives/"+temporaryId)).version).toBe(saved.version);
  checks.push("Version conflicts are shown without dropping selections or overwriting the initiative.");

  saved=await get("/api/leadership/initiatives/"+temporaryId);
  expect((await mutate("DELETE","/api/leadership/initiatives/"+temporaryId,{version:saved.version})).status()).toBe(200);
  temporaryId=null;
  await go("view=intent&id="+catalog.intentId);
  await page.getByRole("button",{name:"＋ Link to initiative",exact:true}).click();
  await dialog.getByLabel("Initiative",{exact:true}).selectOption(original.id);
  await expect(dialog.getByRole("checkbox",{name:catalog.title+" · "+commerce.name,exact:true})).toBeChecked();
  await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
  expect((await get("/api/leadership/initiatives/"+original.id)).version).toBe(original.version);
  checks.push("Linking from an intent preselects that intent and still requires an explicit save.");

  await go("view=initiatives");
  await expect(page.locator(".initiative-card")).toHaveCount(initial.initiatives.length);
  await page.setViewportSize({width:390,height:844});
  await expect(sidebar.getByRole("link",{name:/All initiatives/})).not.toBeVisible();
  await page.reload({waitUntil:"networkidle"});
  await expect(sidebar.getByRole("link",{name:/All initiatives/})).not.toBeVisible();
  await sidebar.locator("summary").click();
  await expect(sidebar.getByRole("link",{name:/All initiatives/})).toBeVisible();
  await sidebar.locator(`[data-workspace-nav="${commerce.id}"]`).click();
  await expect(page.getByRole("heading",{name:commerce.name,exact:true})).toBeVisible();
  await fits(); await capture("workspace-sidebar-mobile");
  await page.setViewportSize({width:1700,height:1120});
  await expect(sidebar.getByRole("link",{name:/All initiatives/})).toBeVisible();
  await go("view=initiatives");
  await capture("workspace-navigation-ready");
  await page.getByRole("radio",{name:"Dark",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await fits(); await capture("workspace-navigation-dark");
  await page.getByRole("radio",{name:"Light",exact:true}).click();
  expect(errors).toEqual([]);
  checks.push("The sidebar responds to mobile and desktop sizes, supports both themes, retains global and workspace navigation, and the temporary test initiative is removed.");
  await writeFile("qa/workspace-navigation-browser.json",JSON.stringify({passed:true,checks,errors,target:base},null,2)+"\n");
  console.log(JSON.stringify({passed:true,checks,errors},null,2));
} catch(error) {
  await capture("workspace-navigation-failure");
  await writeFile("qa/workspace-navigation-browser.json",JSON.stringify({passed:false,checks,errors,error:String(error)},null,2)+"\n");
  throw error;
} finally {
  if(temporaryId) {
    const group=await get("/api/leadership/initiatives/"+temporaryId);
    await mutate("DELETE","/api/leadership/initiatives/"+temporaryId,{version:group.version});
  }
  await browser.close();
}
