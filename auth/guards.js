export function mustBeLoggedIn(req, res, next) {
  if (req.isAuthenticated()) return next();
  res.redirect("/log-in");
}

export function mustBeLoggedOut(req, res, next) {
  if (!req.isAuthenticated()) return next();
  res.redirect("/");
}

// A second lock against forged form posts from other sites, on top of the
// session cookie's SameSite setting. Browsers send an Origin header with a
// form post. If it names a different site, the post is refused.
export function sameOriginOnly(req, res, next) {
  const origin = req.get("origin");
  if (req.method !== "POST" || !origin) return next();
  let host = null;
  try {
    host = new URL(origin).host;
  } catch {
    // "null" and other junk fall through to the refusal
  }
  if (host === req.get("host")) return next();
  res.status(403).render("error", { title: "Not allowed", message: "That form was sent from another site." });
}
