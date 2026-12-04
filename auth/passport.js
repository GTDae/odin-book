// Passport, set up for logging in with a username and a password.
import passportModule from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import bcrypt from "bcryptjs";

// Compared against when the username is unknown, so a wrong username takes
// as long to refuse as a wrong password.
const DUMMY_HASH = bcrypt.hashSync("no such user", 10);

// What the rest of the app may know about the logged in user. No hash.
export const SAFE_USER = { id: true, username: true, displayName: true, bio: true, avatarSeed: true, isGuest: true, createdAt: true };

export function makePassport(prisma) {
  const passport = new passportModule.Passport();

  passport.use(
    new LocalStrategy(async (username, password, done) => {
      try {
        const user = await prisma.user.findUnique({ where: { username: String(username).trim().toLowerCase() } });
        const match = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
        // The guest account has no usable password. It is entered by its own button.
        if (!user || !match || user.isGuest) return done(null, false, { message: "That username and password do not match an account." });
        return done(null, { id: user.id });
      } catch (error) {
        return done(error);
      }
    }),
  );

  // The session holds only the id. The user is read fresh on each request.
  passport.serializeUser((user, done) => done(null, user.id));
  passport.deserializeUser(async (id, done) => {
    try {
      done(null, (await prisma.user.findUnique({ where: { id }, select: SAFE_USER })) ?? false);
    } catch (error) {
      done(error);
    }
  });

  return passport;
}
