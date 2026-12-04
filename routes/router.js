import { Router } from "express";
import { mustBeLoggedIn, mustBeLoggedOut } from "../auth/guards.js";

export function makeRouter({ auth, posts, users, prisma }) {
  const router = Router();

  // The only pages a visitor can see.
  router.get("/sign-up", mustBeLoggedOut, auth.signUpForm);
  router.post("/sign-up", mustBeLoggedOut, auth.signUp);
  router.get("/log-in", mustBeLoggedOut, auth.logInForm);
  router.post("/log-in", mustBeLoggedOut, auth.logIn);
  router.post("/guest", mustBeLoggedOut, auth.guestLogIn);

  // Everything below needs a login, profile pictures included.
  router.use(mustBeLoggedIn);
  router.post("/log-out", auth.logOut);

  // The number beside "Requests" in the menu.
  router.use(async (req, res, next) => {
    res.locals.requestCount = await prisma.follow.count({ where: { followingId: req.user.id, status: "PENDING" } });
    next();
  });

  router.get("/", posts.feed);
  router.post("/posts", posts.createPost);
  router.get("/posts/:id", posts.showPost);
  router.post("/posts/:id/like", posts.toggleLike);
  router.post("/posts/:id/comments", posts.createComment);
  router.get("/posts/:id/delete", posts.deletePostForm);
  router.post("/posts/:id/delete", posts.deletePost);
  router.post("/comments/:id/delete", posts.deleteComment);

  router.get("/users", users.listUsers);
  router.get("/users/:username", users.showUser);
  router.post("/users/:username/follow", users.follow);
  router.post("/users/:username/unfollow", users.unfollow);
  router.get("/requests", users.listRequests);
  router.post("/requests/:username/accept", users.accept);
  router.post("/requests/:username/decline", users.decline);

  router.get("/profile/edit", users.editProfileForm);
  router.post("/profile/edit", users.updateProfile);
  router.post("/profile/picture", users.newPicture);
  router.get("/avatars/:username/:seed.svg", users.avatar);

  return router;
}
