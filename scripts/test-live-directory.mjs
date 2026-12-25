import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {build} from "esbuild";
import {chromium} from "playwright-core";
if(process.env.GITHUB_ACTIONS!=="true")throw Error("Live directory browser contracts run in CI only");
const bundle=await build({entryPoints:["scripts/fixtures/live-directory.tsx"],bundle:true,write:false,platform:"browser",format:"esm",jsx:"automatic",plugins:[{name:"fixture-gateway",setup(build){build.onLoad({filter:/feed-gateway\.ts$/},()=>({contents:`export function gatewayUrl(op,p){return "/api/"+(["media","conversation"].includes(op)?"feed/":"")+op+(p?"?"+p:"")} export function gatewayFetch(op,o,p){return fetch(gatewayUrl(op,p),o)}`}))}}],define:{"process.env.NODE_ENV":'"test"'}});
const now=1800000000;let ended=false,browser;
const stream={id:"public-stream",author:"a".repeat(64),title:"Fixture public live",url:"https://example.com/stream.mp4",starts:now-120,expires:now+30,participants:7};
const bluesky={id:"bluesky:fixture",author:"did:plc:fixture",title:"Fixture Bluesky live",url:"https://example.com/watch",playback:"external",starts:now-60,expires:now+30};
const activitypub={id:"activitypub:fixture",author:"https://video.example/accounts/alice",title:"Fixture ActivityPub live",url:"https://video.example/videos/watch/live",playback:"external",timeBasis:"observed",starts:now,expires:now+30};
const server=createServer((req,res)=>{
 res.setHeader("cache-control","no-store");
 if(req.url==="/api/live"){res.setHeader("content-type","application/json");res.end(JSON.stringify({available:true,streams:ended?[]:[stream,bluesky,activitypub]}));return;}
 if(req.url==="/fixture.js"){res.setHeader("content-type","text/javascript");res.end(bundle.outputFiles[0].contents);return;}
 if(req.url==="/"){res.setHeader("content-type","text/html");res.end('<!doctype html><div id="root"></div><script type="module" src="/fixture.js"></script>');return;}
 res.writeHead(404).end();
});
try{
 server.listen(0,"127.0.0.1");await once(server,"listening");const origin=`http://127.0.0.1:${server.address().port}`;
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});const page=await browser.newPage();
 const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",route=>{if(new URL(route.request().url()).origin!==origin){external.push(route.request().url());return route.abort();}return route.continue();});
 await page.clock.install({time:now*1000});await page.goto(origin);await page.getByText("Fixture public live",{exact:true}).waitFor();
 const link=page.locator("li").filter({hasText:"Fixture Bluesky live"}).getByRole("link",{name:"Watch on streaming site"});
 const ap=page.locator("li").filter({hasText:"Fixture ActivityPub live"});
 assert.equal(await ap.getByRole("link").getAttribute("href"),activitypub.url);
 assert.equal(await ap.getByRole("link").getAttribute("rel"),"noopener noreferrer");
 assert.match(await ap.innerText(),/Live at last check/);
 assert.doesNotMatch(await ap.innerText(),/minutes|participants/);
 assert.equal(await link.getAttribute("href"),bluesky.url);assert.equal(await link.getAttribute("rel"),"noopener noreferrer");
 assert.match(await page.locator("section").innerText(),/2 minutes · 7 participants/);
 await page.getByRole("button",{name:"Watch stream"}).click();assert.equal(await page.locator("video").count(),1);
 assert.ok((await page.locator("video").getAttribute("src")).startsWith("/api/feed/media?"));
 await page.clock.fastForward(31_000);await page.getByText("No live streams from these accounts right now.").waitFor();assert.equal(await page.locator("video").count(),0);assert.equal(await link.count(),0);assert.equal(await ap.count(),0);
 ended=true;await page.clock.fastForward(60_000);assert.equal(await page.getByText("Fixture public live",{exact:true}).count(),0);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log("PASS public live directory playback selection, bounded expiry and ended refresh");
}finally{await browser?.close();server.close();}
