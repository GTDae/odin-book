// These tests need the local PostgreSQL server. They make a database of
// their own, apply the migrations to it, and drop it afterwards.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import pg from "pg";
import "dotenv/config";
import { createApp } from "../app.js";
import { createPrisma } from "../lib/prisma.js";
import { avatarSvg } from "../lib/avatar.js";
import { safeReturn } from "../lib/errors.js";

const NAME = "odin_book_test";
const real = new URL(process.env.DATABASE_URL);
const adminUrl = Object.assign(new URL(real), { pathname: "/postgres" }).href;
const testUrl = Object.assign(new URL(real), { pathname: `/${NAME}` }).href;
const PASSWORD = "correct horse battery";

async function admin(sql) {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

let prisma;
let server;
let base;
const serverErrors = [];

before(async () => {
  await admin(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
  await admin(`CREATE DATABASE ${NAME}`);
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: testUrl }, stdio: "pipe" });
  prisma = createPrisma(testUrl);
  const app = createApp({ prisma, sessionSecret: "test-only-secret", production: false, saltRounds: 4, sessionCheckPeriod: 0, sessionLogger: false, log: (error) => serverErrors.push(error) });
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  server.closeAllConnections();
  await prisma.$disconnect();
  await admin(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
});

beforeEach(async () => {
  serverErrors.length = 0;
  await prisma.$executeRaw`TRUNCATE "User", "Session", "Follow", "Post", "Like", "Comment" RESTART IDENTITY CASCADE`;
});

// A tiny browser: keeps cookies between requests.
function browser() {
  let cookie = "";
  const request = async (url, options = {}) => {
    const response = await fetch(base + url, { redirect: "manual", ...options, headers: { ...options.headers, cookie } });
    const set = response.headers.getSetCookie();
    if (set.length > 0) cookie = set.map((line) => line.split(";")[0]).join("; ");
    return response;
  };
  return {
    get: (url) => request(url),
    page: async (url) => (await request(url)).text(),
    post: (url, fields = {}, headers = {}) =>
      request(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(fields) }),
  };
}

async function someone(username) {
  const tab = browser();
  const response = await tab.post("/sign-up", { username, password: PASSWORD, confirmPassword: PASSWORD });
  assert.equal(response.status, 302);
  tab.username = username;
  tab.id = (await prisma.user.findUnique({ where: { username } })).id;
  tab.say = async (body) => Number((await tab.post("/posts", { body })).headers.get("location").split("/").pop());
  return tab;
}
// A follows B, and B accepts.
async function follows(a, b) {
  await a.post(`/users/${b.username}/follow`);
  await b.post(`/requests/${a.username}/accept`);
}
const postsOn = (html) => [...html.matchAll(/<p class="post-body">([^<]*)<\/p>/g)].map((match) => match[1]);
const location = (response) => response.headers.get("location");

// ---------- signing in ----------

test("a visitor sees only the log in and sign up pages", async () => {
  const visitor = browser();
  for (const url of ["/", "/users", "/users/naledi", "/requests", "/posts/1", "/profile/edit", "/avatars/naledi/0.svg"]) {
    const response = await visitor.get(url);
    assert.equal(response.status, 302, url);
    assert.equal(location(response), "/log-in", url);
  }
  for (const url of ["/posts", "/posts/1/like", "/users/naledi/follow", "/log-out"]) {
    assert.equal(location(await visitor.post(url, { body: "Hello" })), "/log-in", url);
  }
  assert.equal((await visitor.get("/log-in")).status, 200);
  assert.equal((await visitor.get("/sign-up")).status, 200);
  assert.equal(await prisma.post.count(), 0);
});

test("signing up stores a hash, lower cases the username and logs you in", async () => {
  const tab = browser();
  const response = await tab.post("/sign-up", { username: "Naledi", password: PASSWORD, confirmPassword: PASSWORD });
  assert.equal(location(response), "/profile/edit");
  const user = await prisma.user.findUnique({ where: { username: "naledi" } });
  assert.match(user.passwordHash, /^\$2/);
  assert.equal(user.displayName, "naledi");
  assert.equal(await prisma.session.count(), 1);
  assert.equal((await tab.get("/")).status, 200);
});

test("sign up refuses a bad username, a short password, a mismatch and a taken name", async () => {
  const bad = await browser().post("/sign-up", { username: "a b", password: "short", confirmPassword: "other" });
  assert.equal(bad.status, 400);
  const html = await bad.text();
  for (const message of ["A username is 3 to 30", "at least 8 characters", "do not match"]) assert.ok(html.includes(message), message);
  await someone("naledi");
  const taken = await browser().post("/sign-up", { username: "NALEDI", password: PASSWORD, confirmPassword: PASSWORD });
  assert.equal(taken.status, 400);
  assert.ok((await taken.text()).includes("That username is taken."));
  assert.equal(await prisma.user.count(), 1);
});

test("log in, log out, and a wrong password", async () => {
  await someone("naledi");
  const tab = browser();
  assert.equal((await tab.post("/log-in", { username: "naledi", password: "wrong password" })).status, 401);
  assert.equal((await tab.post("/log-in", { username: "nobody", password: PASSWORD })).status, 401);
  assert.equal(location(await tab.post("/log-in", { username: " Naledi ", password: PASSWORD })), "/");
  assert.equal((await tab.get("/")).status, 200);
  assert.equal(location(await tab.post("/log-out")), "/log-in");
  assert.equal(location(await tab.get("/")), "/log-in");
});

test("the guest button logs a visitor in to one shared account, which cannot be logged in to by password or change its profile", async () => {
  const first = browser();
  assert.equal(location(await first.post("/guest")), "/");
  assert.ok((await first.page("/")).includes("Guest"));
  await browser().post("/guest");
  assert.equal(await prisma.user.count({ where: { isGuest: true } }), 1);
  assert.equal((await first.post("/profile/edit", { displayName: "Hacked" })).status, 403);
  assert.equal((await first.post("/profile/picture")).status, 403);
  assert.equal((await prisma.user.findUnique({ where: { username: "guest" } })).displayName, "Guest");
  assert.equal((await browser().post("/log-in", { username: "guest", password: "" })).status, 401);
  // A guest can still take part.
  assert.equal((await first.post("/posts", { body: "Just looking" })).status, 302);
});

test("a form sent from another site is refused", async () => {
  const naledi = await someone("naledi");
  const forged = await naledi.post("/posts", { body: "Buy things" }, { Origin: "https://evil.example" });
  assert.equal(forged.status, 403);
  assert.equal(await prisma.post.count(), 0);
  const own = await naledi.post("/posts", { body: "Mine" }, { Origin: base });
  assert.equal(own.status, 302);
});

// ---------- posts ----------

test("a post shows its content, author, likes and comments", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const id = await naledi.say("First post\nwith two lines");
  await thabo.post(`/posts/${id}/like`);
  await thabo.post(`/posts/${id}/comments`, { body: "Welcome" });
  const html = await naledi.page(`/posts/${id}`);
  assert.ok(html.includes("First post\nwith two lines"));
  assert.ok(html.includes('href="/users/naledi"'));
  assert.ok(html.includes("1 like<"));
  assert.ok(html.includes("1 comment<"));
  assert.ok(html.includes("Welcome"));
  assert.ok(html.includes('aria-pressed="false"')); // naledi has not liked her own post
  assert.ok((await thabo.page(`/posts/${id}`)).includes('aria-pressed="true"'));
});

test("an empty or too long post is refused and the draft is kept", async () => {
  const naledi = await someone("naledi");
  assert.equal((await naledi.post("/posts", { body: "   " })).status, 400);
  const long = await naledi.post("/posts", { body: "x".repeat(1001) });
  assert.equal(long.status, 400);
  assert.ok((await long.text()).includes("A post is 1 to 1000 characters."));
  assert.equal(await prisma.post.count(), 0);
});

test("what a user writes is shown as text, never as markup", async () => {
  const naledi = await someone("naledi");
  const id = await naledi.say('<script>alert("x")</script>');
  await naledi.post("/profile/edit", { displayName: "<b>Naledi</b>", bio: "<img src=x>" });
  const html = await naledi.page(`/posts/${id}`);
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<b>Naledi</b>"));
  assert.ok(!(await naledi.page("/users/naledi")).includes("<img src=x>"));
});

test("liking twice takes the like back, and a post can be liked once a person", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const id = await naledi.say("Like me");
  const response = await thabo.post(`/posts/${id}/like`, { returnTo: "/users/naledi" });
  assert.equal(location(response), `/users/naledi#post-${id}`);
  await naledi.post(`/posts/${id}/like`);
  assert.equal(await prisma.like.count(), 2);
  await thabo.post(`/posts/${id}/like`);
  assert.equal(await prisma.like.count(), 1);
  assert.equal((await thabo.post("/posts/999/like")).status, 404);
});

test("the return address after a like must be a path on this site", async () => {
  assert.equal(safeReturn("/users/naledi?x=1"), "/users/naledi?x=1");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", undefined, 5]) assert.equal(safeReturn(bad, "/safe"), "/safe", String(bad));
  const naledi = await someone("naledi");
  const id = await naledi.say("Post");
  assert.equal(location(await naledi.post(`/posts/${id}/like`, { returnTo: "https://evil.example/" })), `/posts/${id}#post-${id}`);
});

test("comments: anyone logged in can add one, empty ones are refused", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const id = await naledi.say("Post");
  assert.equal(location(await thabo.post(`/posts/${id}/comments`, { body: " Nice one " })), `/posts/${id}#comment-1`);
  assert.equal((await thabo.post(`/posts/${id}/comments`, { body: "" })).status, 400);
  assert.equal((await thabo.post(`/posts/${id}/comments`, { body: "x".repeat(501) })).status, 400);
  assert.equal((await thabo.post("/posts/999/comments", { body: "Hello" })).status, 404);
  assert.deepEqual((await prisma.comment.findMany()).map((comment) => comment.body), ["Nice one"]);
});

test("a comment can be deleted by its writer or the post's author, and nobody else", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const sipho = await someone("sipho");
  const id = await naledi.say("Post");
  await thabo.post(`/posts/${id}/comments`, { body: "One" });
  await thabo.post(`/posts/${id}/comments`, { body: "Two" });
  assert.equal((await sipho.post("/comments/1/delete")).status, 403);
  assert.equal((await thabo.post("/comments/1/delete")).status, 302);
  assert.equal((await naledi.post("/comments/2/delete")).status, 302);
  assert.equal(await prisma.comment.count(), 0);
});

test("only its author can delete a post, after a page that asks first", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const id = await naledi.say("Short lived");
  await thabo.post(`/posts/${id}/like`);
  await thabo.post(`/posts/${id}/comments`, { body: "Hello" });
  assert.equal((await thabo.get(`/posts/${id}/delete`)).status, 403);
  assert.equal((await thabo.post(`/posts/${id}/delete`)).status, 403);
  assert.ok(!(await thabo.page(`/posts/${id}`)).includes(`/posts/${id}/delete`));
  assert.ok((await naledi.page(`/posts/${id}/delete`)).includes("1 like and 1 comment"));
  assert.equal(location(await naledi.post(`/posts/${id}/delete`)), "/users/naledi");
  assert.deepEqual([await prisma.post.count(), await prisma.like.count(), await prisma.comment.count()], [0, 0, 0]);
});

// ---------- following ----------

test("a follow starts as a request, and counts only once it is accepted", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  await thabo.say("Thabo's post");
  assert.equal(location(await naledi.post("/users/thabo/follow", { returnTo: "/users" })), "/users#user-thabo");
  assert.equal((await prisma.follow.findFirst()).status, "PENDING");
  assert.deepEqual(postsOn(await naledi.page("/")), []);
  assert.ok((await naledi.page("/users")).includes("Requested"));
  // Thabo sees the request, in the menu and on the requests page.
  assert.match(await thabo.page("/"), /Requests <span class="badge">1/);
  assert.ok((await thabo.page("/requests")).includes("@naledi"));
  await thabo.post("/requests/naledi/accept");
  assert.equal((await prisma.follow.findFirst()).status, "ACCEPTED");
  assert.deepEqual(postsOn(await naledi.page("/")), ["Thabo&#39;s post"]);
  assert.ok((await naledi.page("/users")).includes("Following"));
  // Following is one way. Thabo does not see Naledi's posts.
  await naledi.say("Naledi's post");
  assert.deepEqual(postsOn(await thabo.page("/")), ["Thabo&#39;s post"]);
});

test("a request can be declined, cancelled, and sent only once", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  await naledi.post("/users/thabo/follow");
  await naledi.post("/users/thabo/follow");
  assert.equal(await prisma.follow.count(), 1);
  await thabo.post("/requests/naledi/decline");
  assert.equal(await prisma.follow.count(), 0);
  await naledi.post("/users/thabo/follow");
  await naledi.post("/users/thabo/unfollow"); // cancels the request
  assert.equal(await prisma.follow.count(), 0);
  assert.equal((await thabo.post("/requests/naledi/accept")).status, 404);
});

test("nobody can accept a request on someone else's behalf, or their own", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const sipho = await someone("sipho");
  await naledi.post("/users/thabo/follow");
  assert.equal((await sipho.post("/requests/naledi/accept")).status, 404);
  assert.equal((await naledi.post("/requests/naledi/accept")).status, 404);
  assert.equal((await naledi.post("/requests/thabo/accept")).status, 404);
  assert.equal((await prisma.follow.findFirst()).status, "PENDING");
  assert.equal(thabo.id, 2);
});

test("sending a second request does not undo an accepted follow, and you cannot follow yourself or nobody", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  await follows(naledi, thabo);
  await naledi.post("/users/thabo/follow");
  assert.equal((await prisma.follow.findFirst()).status, "ACCEPTED");
  assert.equal((await naledi.post("/users/naledi/follow")).status, 403);
  assert.equal((await naledi.post("/users/nobody/follow")).status, 404);
  await naledi.post("/users/thabo/unfollow");
  assert.equal(await prisma.follow.count(), 0);
});

test("the feed is my posts and those of people I follow, newest first, and nobody else's", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const sipho = await someone("sipho");
  await follows(naledi, thabo);
  await thabo.say("One, from Thabo");
  await sipho.say("Two, from Sipho");
  await naledi.say("Three, from Naledi");
  await thabo.say("Four, from Thabo");
  assert.deepEqual(postsOn(await naledi.page("/")), ["Four, from Thabo", "Three, from Naledi", "One, from Thabo"]);
  assert.deepEqual(postsOn(await sipho.page("/")), ["Two, from Sipho"]);
});

test("the feed shows twenty posts and a link to older ones", async () => {
  const naledi = await someone("naledi");
  await prisma.post.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ body: `Post ${i + 1}`, authorId: naledi.id })) });
  const first = await naledi.page("/");
  assert.equal(postsOn(first).length, 20);
  assert.ok(first.includes('href="/?before=6"'));
  const second = await naledi.page("/?before=6");
  assert.deepEqual(postsOn(second), ["Post 5", "Post 4", "Post 3", "Post 2", "Post 1"]);
  assert.ok(!second.includes("Older posts"));
});

test("the people page lists everyone else with the button that fits", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  const sipho = await someone("sipho");
  await someone("anele");
  await follows(naledi, thabo);
  await sipho.post("/users/naledi/follow");
  const html = await naledi.page("/users");
  const row = (username) => html.slice(html.indexOf(`id="user-${username}"`)).split("</li>")[0];
  assert.ok(!html.includes('id="user-naledi"'));
  assert.ok(row("thabo").includes("Unfollow") && !row("thabo").includes("/follow\""));
  assert.ok(row("sipho").includes("Wants to follow you") && row("sipho").includes("/requests/sipho/accept"));
  assert.ok(row("anele").includes('action="/users/anele/follow"'));
});

// ---------- profiles ----------

test("a profile page has the person's details, picture, counts and posts", async () => {
  const naledi = await someone("naledi");
  const thabo = await someone("thabo");
  await naledi.post("/profile/edit", { displayName: "  Naledi   M ", bio: "Weekend hiker." });
  await naledi.say("Out on the trail");
  await follows(thabo, naledi);
  const html = await thabo.page("/users/naledi");
  for (const piece of ["<h1>Naledi M</h1>", "@naledi", "Weekend hiker.", "/avatars/naledi/0.svg", "1 follower", "Following 0", "Out on the trail", "Unfollow"]) assert.ok(html.includes(piece), piece);
  assert.ok((await naledi.page("/users/naledi")).includes("Edit your profile"));
  assert.equal((await thabo.get("/users/nobody")).status, 404);
  assert.equal((await thabo.get("/users/NALEDI")).status, 200);
});

test("profile changes are checked, and only the profile fields are read", async () => {
  const naledi = await someone("naledi");
  assert.equal((await naledi.post("/profile/edit", { displayName: "", bio: "x" })).status, 400);
  assert.equal((await naledi.post("/profile/edit", { displayName: "Naledi", bio: "x".repeat(301) })).status, 400);
  await naledi.post("/profile/edit", { displayName: "Naledi", bio: "Hi", username: "admin", isGuest: "true" });
  const user = await prisma.user.findUnique({ where: { id: naledi.id } });
  assert.deepEqual([user.username, user.isGuest, user.displayName, user.bio], ["naledi", false, "Naledi", "Hi"]);
});

test("profile pictures are drawn from the username, and can be redrawn", async () => {
  const naledi = await someone("naledi");
  const picture = await naledi.get("/avatars/naledi/0.svg");
  assert.equal(picture.status, 200);
  assert.match(picture.headers.get("content-type"), /svg/);
  const svg = await picture.text();
  assert.equal(svg, avatarSvg("naledi", 0)); // the same every time
  assert.notEqual(avatarSvg("naledi", 0), avatarSvg("thabo", 0));
  assert.notEqual(avatarSvg("naledi", 0), avatarSvg("naledi", 1));
  // Left and right halves match: every square at column 0 has one at column 4.
  const squares = [...svg.matchAll(/<rect x="(\d)" y="(\d)"/g)].map((match) => `${match[1]},${match[2]}`);
  for (const square of squares) assert.ok(squares.includes(`${4 - Number(square[0])},${square[2]}`));
  await naledi.post("/profile/picture");
  assert.ok((await naledi.page("/users/naledi")).includes("/avatars/naledi/1.svg"));
  assert.equal((await naledi.get("/avatars/..%2Fx/0.svg")).status, 404);
});

test("missing pages are 404s and nothing logged a server error", async () => {
  const naledi = await someone("naledi");
  for (const url of ["/nope", "/posts/999", "/posts/abc", "/users/a"]) assert.equal((await naledi.get(url)).status, 404, url);
  assert.deepEqual(serverErrors, []);
});
