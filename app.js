// Kuier: a small social site. Follow requests, posts, likes and comments.
// Run with: npm run dev   (see the README for the environment variables)
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import session from "express-session";
import { PrismaSessionStore } from "@quixo3/prisma-session-store";
import { makePassport } from "./auth/passport.js";
import { sameOriginOnly } from "./auth/guards.js";
import { makeAuthController } from "./controllers/authController.js";
import { makePostController } from "./controllers/postController.js";
import { makeUserController } from "./controllers/userController.js";
import { makeRouter } from "./routes/router.js";
import { avatarUrl } from "./lib/avatar.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ONE_WEEK = 7 * 24 * 60 * 60 * 1000;
const dateFormat = new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short" });

export function createApp({
  prisma,
  sessionSecret = process.env.SESSION_SECRET,
  production = process.env.NODE_ENV === "production",
  saltRounds,
  sessionCheckPeriod = 2 * 60 * 1000,
  sessionLogger,
  log = console.error,
}) {
  if (!sessionSecret) throw new Error("SESSION_SECRET is not set. Copy .env.sample to .env and fill it in.");

  const app = express();
  const passport = makePassport(prisma);

  app.set("views", path.join(here, "views"));
  app.set("view engine", "ejs");
  if (production) app.set("trust proxy", 1);

  app.locals.formatDate = (date) => dateFormat.format(date);
  app.locals.avatarUrl = avatarUrl;
  app.locals.plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

  // Only the stylesheet is public. Everything else waits behind the login.
  app.use(express.static(path.join(here, "public")));
  app.use(
    session({
      // Sessions are rows in the Session table, written through Prisma.
      store: new PrismaSessionStore(prisma, { checkPeriod: sessionCheckPeriod, dbRecordIdIsSessionId: true, logger: sessionLogger }),
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: { maxAge: ONE_WEEK, httpOnly: true, sameSite: "lax", secure: production },
    }),
  );
  app.use(passport.session());
  app.use(express.urlencoded({ extended: false, limit: "20kb" }));
  app.use((req, res, next) => {
    res.locals.currentUser = req.user;
    res.locals.requestCount = 0;
    next();
  });
  app.use(sameOriginOnly);

  app.use(
    "/",
    makeRouter({
      prisma,
      auth: makeAuthController(prisma, passport, { saltRounds }),
      posts: makePostController(prisma),
      users: makeUserController(prisma),
    }),
  );

  app.use((req, res) => {
    res.status(404).render("error", { title: "Page not found", message: "There is no page at that address." });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // The session store refreshes a session's expiry after the page has
    // gone out. If that fails there is no response left to change. The one
    // expected failure is a session deleted in the meantime (P2025).
    if (res.headersSent) {
      if (err.code !== "P2025") log(err);
      return;
    }
    if (!err.statusCode) log(err);
    const status = err.statusCode ?? 500;
    res.status(status).render("error", {
      title: status === 404 ? "Not found" : status === 403 ? "Not allowed" : "Something went wrong",
      message: err.statusCode ? err.message : "The server hit a problem. Please try again.",
    });
  });

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { createPrisma } = await import("./lib/prisma.js");
  const PORT = process.env.PORT || 3000;
  createApp({ prisma: createPrisma() }).listen(PORT, (error) => {
    if (error) throw error;
    console.log(`Kuier listening on port ${PORT}`);
  });
}
