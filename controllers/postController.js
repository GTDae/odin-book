import { NotFoundError, ForbiddenError, toId, safeReturn } from "../lib/errors.js";
import { feedAuthorIds } from "../lib/follows.js";

const PAGE_SIZE = 20;
const AUTHOR = { select: { id: true, username: true, displayName: true, avatarSeed: true } };

// Everything a post needs to be shown: its author, its counts, and whether
// the logged in user has liked it.
export const postInclude = (meId) => ({
  author: AUTHOR,
  _count: { select: { likes: true, comments: true } },
  likes: { where: { userId: meId }, select: { userId: true } },
});

const clean = (value) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "");

export function makePostController(prisma) {
  // GET /  Recent posts from me and the people I follow, newest first.
  async function feed(req, res, { status = 200, errors = [], draft = "" } = {}) {
    const before = /^\d{1,9}$/.test(String(req.query.before ?? "")) ? Number(req.query.before) : null;
    const posts = await prisma.post.findMany({
      where: { authorId: { in: await feedAuthorIds(prisma, req.user.id) }, ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: "desc" },
      take: PAGE_SIZE + 1,
      include: postInclude(req.user.id),
    });
    const more = posts.length > PAGE_SIZE;
    if (more) posts.pop();
    res.status(status).render("feed", { title: "Your feed", posts, older: more ? posts.at(-1).id : null, errors, draft, returnTo: req.originalUrl });
  }

  // POST /posts
  async function createPost(req, res) {
    const body = clean(req.body?.body);
    if (body.length < 1 || body.length > 1000) {
      return feed(req, res, { status: 400, errors: [{ msg: "A post is 1 to 1000 characters." }], draft: body.slice(0, 1000) });
    }
    const post = await prisma.post.create({ data: { body, authorId: req.user.id } });
    res.redirect(`/posts/${post.id}`);
  }

  async function loadPost(req) {
    const post = await prisma.post.findUnique({ where: { id: toId(req.params.id) }, include: postInclude(req.user.id) });
    if (!post) throw new NotFoundError("That post does not exist.");
    return post;
  }

  // GET /posts/:id  One post with its comments.
  async function showPost(req, res, { status = 200, errors = [], draft = "" } = {}) {
    const post = await loadPost(req);
    const comments = await prisma.comment.findMany({ where: { postId: post.id }, orderBy: { id: "asc" }, include: { author: AUTHOR } });
    res.status(status).render("post", { title: `Post by ${post.author.displayName}`, post, comments, errors, draft, returnTo: req.originalUrl.split("?")[0] });
  }

  // POST /posts/:id/like  Likes the post, or takes the like back.
  async function toggleLike(req, res) {
    const post = await loadPost(req);
    const key = { userId_postId: { userId: req.user.id, postId: post.id } };
    if (post.likes.length > 0) await prisma.like.deleteMany({ where: { userId: req.user.id, postId: post.id } });
    else await prisma.like.upsert({ where: key, update: {}, create: { userId: req.user.id, postId: post.id } });
    res.redirect(`${safeReturn(req.body?.returnTo, `/posts/${post.id}`).split("#")[0]}#post-${post.id}`);
  }

  // POST /posts/:id/comments
  async function createComment(req, res) {
    const body = clean(req.body?.body);
    if (body.length < 1 || body.length > 500) {
      return showPost(req, res, { status: 400, errors: [{ msg: "A comment is 1 to 500 characters." }], draft: body.slice(0, 500) });
    }
    const post = await loadPost(req);
    const comment = await prisma.comment.create({ data: { body, postId: post.id, authorId: req.user.id } });
    res.redirect(`/posts/${post.id}#comment-${comment.id}`);
  }

  // GET /posts/:id/delete  Asks first.
  async function deletePostForm(req, res) {
    const post = await loadPost(req);
    if (post.authorId !== req.user.id) throw new ForbiddenError("Only its author can delete a post.");
    res.render("post-delete", { title: "Delete this post?", post });
  }

  // POST /posts/:id/delete
  async function deletePost(req, res) {
    const post = await loadPost(req);
    if (post.authorId !== req.user.id) throw new ForbiddenError("Only its author can delete a post.");
    await prisma.post.delete({ where: { id: post.id } }); // its likes and comments go with it
    res.redirect(`/users/${req.user.username}`);
  }

  // POST /comments/:id/delete  Its writer, or the author of the post it is on.
  async function deleteComment(req, res) {
    const comment = await prisma.comment.findUnique({ where: { id: toId(req.params.id) }, include: { post: { select: { authorId: true } } } });
    if (!comment) throw new NotFoundError("That comment does not exist.");
    if (comment.authorId !== req.user.id && comment.post.authorId !== req.user.id) throw new ForbiddenError("You cannot delete that comment.");
    await prisma.comment.delete({ where: { id: comment.id } });
    res.redirect(`/posts/${comment.postId}#comments`);
  }

  return { feed: (req, res) => feed(req, res), createPost, showPost: (req, res) => showPost(req, res), toggleLike, createComment, deletePostForm, deletePost, deleteComment };
}
