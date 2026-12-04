import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";

export const GUEST_USERNAME = "guest";

export function validateSignUp(body = {}) {
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const errors = [];
  if (!/^[a-z0-9_]{3,30}$/.test(username)) errors.push({ msg: "A username is 3 to 30 letters, numbers or underscores." });
  if (password.length < 8) errors.push({ msg: "Choose a password of at least 8 characters." });
  else if (Buffer.byteLength(password) > 72) errors.push({ msg: "A password can be up to 72 characters." });
  if (body.confirmPassword !== password) errors.push({ msg: "The two passwords do not match." });
  return { username, password, errors };
}

export function makeAuthController(prisma, passport, { saltRounds = 10 } = {}) {
  const signUpForm = (req, res) => res.render("sign-up", { title: "Sign up", username: "", errors: [] });

  async function signUp(req, res, next) {
    const { username, password, errors } = validateSignUp(req.body);
    const refuse = (list) => res.status(400).render("sign-up", { title: "Sign up", username, errors: list });
    if (errors.length > 0) return refuse(errors);
    let user;
    try {
      user = await prisma.user.create({ data: { username, displayName: username, passwordHash: await bcrypt.hash(password, saltRounds) } });
    } catch (error) {
      // P2002 is Prisma's code for a broken unique rule.
      if (error.code === "P2002") return refuse([{ msg: "That username is taken." }]);
      throw error;
    }
    req.login({ id: user.id }, (error) => (error ? next(error) : res.redirect("/profile/edit")));
  }

  const logInForm = (req, res) => res.render("log-in", { title: "Log in", username: "", errors: [] });

  function logIn(req, res, next) {
    passport.authenticate("local", (error, user, info) => {
      if (error) return next(error);
      if (!user) {
        return res.status(401).render("log-in", {
          title: "Log in",
          username: String(req.body?.username ?? ""),
          errors: [{ msg: info?.message ?? "Give your username and password." }],
        });
      }
      req.login(user, (loginError) => (loginError ? next(loginError) : res.redirect("/")));
    })(req, res, next);
  }

  // Lets a visitor look around without making an account. Everyone who
  // uses it shares one account, which cannot change its profile.
  async function guestLogIn(req, res, next) {
    const guest = await prisma.user.upsert({
      where: { username: GUEST_USERNAME },
      update: {},
      create: {
        username: GUEST_USERNAME,
        displayName: "Guest",
        bio: "A shared account for looking around.",
        isGuest: true,
        // A random hash nobody knows the password for.
        passwordHash: await bcrypt.hash(randomBytes(24).toString("hex"), saltRounds),
      },
    });
    req.login({ id: guest.id }, (error) => (error ? next(error) : res.redirect("/")));
  }

  const logOut = (req, res, next) => req.logout((error) => (error ? next(error) : res.redirect("/log-in")));

  return { signUpForm, signUp, logInForm, logIn, guestLogIn, logOut };
}
