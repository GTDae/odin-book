import { NotFoundError, ForbiddenError, safeReturn } from "../lib/errors.js";
import { relationsFor } from "../lib/follows.js";
import { avatarSvg } from "../lib/avatar.js";
import { postInclude } from "./postController.js";

const CARD = { id: true, username: true, displayName: true, bio: true, avatarSeed: true };

export function makeUserController(prisma) {
  async function findUser(req) {
    const username = String(req.params.username).toLowerCase();
    const user = /^[a-z0-9_]{3,30}$/.test(username) ? await prisma.user.findUnique({ where: { username }, select: { ...CARD, createdAt: true, isGuest: true } }) : null;
    if (!user) throw new NotFoundError("That person does not exist.");
    return user;
  }
  const back = (req, res, user) => res.redirect(`${safeReturn(req.body?.returnTo, `/users/${user.username}`).split("#")[0]}#user-${user.username}`);

  // GET /users  Everyone else, with a button that fits how we stand.
  async function listUsers(req, res) {
    const users = await prisma.user.findMany({ where: { id: { not: req.user.id } }, orderBy: { displayName: "asc" }, select: CARD, take: 200 });
    const relations = await relationsFor(prisma, req.user.id, users.map((user) => user.id));
    res.render("users", { title: "People", users, relations, returnTo: "/users" });
  }

  // GET /users/:username  Profile information, picture and posts.
  async function showUser(req, res) {
    const user = await findUser(req);
    const [posts, followers, following, relations] = await Promise.all([
      prisma.post.findMany({ where: { authorId: user.id }, orderBy: { id: "desc" }, take: 50, include: postInclude(req.user.id) }),
      prisma.follow.count({ where: { followingId: user.id, status: "ACCEPTED" } }),
      prisma.follow.count({ where: { followerId: user.id, status: "ACCEPTED" } }),
      relationsFor(prisma, req.user.id, [user.id]),
    ]);
    res.render("user", { title: user.displayName, user, posts, followers, following, relation: relations.get(user.id), returnTo: `/users/${user.username}` });
  }

  // POST /users/:username/follow  Sends a follow request.
  async function follow(req, res) {
    const user = await findUser(req);
    if (user.id === req.user.id) throw new ForbiddenError("You cannot follow yourself.");
    // If a row exists already, pending or accepted, it is left as it is.
    await prisma.follow.upsert({
      where: { followerId_followingId: { followerId: req.user.id, followingId: user.id } },
      update: {},
      create: { followerId: req.user.id, followingId: user.id },
    });
    back(req, res, user);
  }

  // POST /users/:username/unfollow  Unfollows, or takes back a request.
  async function unfollow(req, res) {
    const user = await findUser(req);
    await prisma.follow.deleteMany({ where: { followerId: req.user.id, followingId: user.id } });
    back(req, res, user);
  }

  // GET /requests  People waiting for my answer.
  async function listRequests(req, res) {
    const requests = await prisma.follow.findMany({ where: { followingId: req.user.id, status: "PENDING" }, orderBy: { createdAt: "asc" }, include: { follower: { select: CARD } } });
    res.render("requests", { title: "Follow requests", requests });
  }

  // POST /requests/:username/accept and /decline
  // Only a request made to me can be answered by me: the row is found by
  // their id as follower and my id as the one followed.
  const answer = (accept) =>
    async function answerRequest(req, res) {
      const user = await findUser(req);
      const where = { followerId: user.id, followingId: req.user.id, status: "PENDING" };
      const { count } = accept ? await prisma.follow.updateMany({ where, data: { status: "ACCEPTED" } }) : await prisma.follow.deleteMany({ where });
      if (count === 0) throw new NotFoundError("There is no request from that person.");
      res.redirect(safeReturn(req.body?.returnTo, "/requests"));
    };

  // GET /profile/edit
  const editProfileForm = (req, res) => res.render("profile-edit", { title: "Edit your profile", values: req.user, errors: [], saved: req.query.saved === "1" });

  // POST /profile/edit
  async function updateProfile(req, res) {
    if (req.user.isGuest) throw new ForbiddenError("The guest account's profile cannot be changed.");
    const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim().replace(/\s+/g, " ") : "";
    const bio = typeof req.body?.bio === "string" ? req.body.bio.replace(/\r\n/g, "\n").trim() : "";
    const errors = [];
    if (displayName.length < 1 || displayName.length > 40) errors.push({ msg: "A display name is 1 to 40 characters." });
    if (bio.length > 300) errors.push({ msg: "A bio can be up to 300 characters." });
    if (errors.length > 0) return res.status(400).render("profile-edit", { title: "Edit your profile", values: { ...req.user, displayName, bio }, errors, saved: false });
    await prisma.user.update({ where: { id: req.user.id }, data: { displayName, bio } });
    res.redirect("/profile/edit?saved=1");
  }

  // POST /profile/picture  Draws a new profile picture.
  async function newPicture(req, res) {
    if (req.user.isGuest) throw new ForbiddenError("The guest account's profile cannot be changed.");
    await prisma.user.update({ where: { id: req.user.id }, data: { avatarSeed: { increment: 1 } } });
    res.redirect("/profile/edit");
  }

  // GET /avatars/:username/:seed.svg
  // The picture depends only on the address, so a browser may keep it.
  function avatar(req, res) {
    const { username, seed } = req.params;
    if (!/^[a-z0-9_]{3,30}$/.test(username) || !/^\d{1,6}$/.test(seed)) throw new NotFoundError();
    res.set("Cache-Control", "private, max-age=31536000, immutable").type("image/svg+xml").send(avatarSvg(username, Number(seed)));
  }

  return { listUsers, showUser, follow, unfollow, listRequests, accept: answer(true), decline: answer(false), editProfileForm, updateProfile, newPicture, avatar };
}
