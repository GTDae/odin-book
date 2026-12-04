// npm run seed
// Fills an empty database with made up people, posts, follows, likes and
// comments, using Faker. Everyone gets the password "password-for-demo".
// It also makes the guest account and has it follow a few people, so a
// guest's feed has something in it.
import "dotenv/config";
import bcrypt from "bcryptjs";
import { faker } from "@faker-js/faker";
import { createPrisma } from "../lib/prisma.js";
import { GUEST_USERNAME } from "../controllers/authController.js";

const prisma = createPrisma();
if ((await prisma.user.count({ where: { isGuest: false } })) > 0) {
  console.log("There are already people in the database. Nothing was added.");
  await prisma.$disconnect();
  process.exit(0);
}

faker.seed(2026); // the same made up people every time
const passwordHash = await bcrypt.hash("password-for-demo", 10);
const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

// People
const users = [];
const taken = new Set([GUEST_USERNAME]);
while (users.length < 12) {
  const first = faker.person.firstName();
  const last = faker.person.lastName();
  const username = `${first}_${last}`.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 30);
  if (username.length < 3 || taken.has(username)) continue;
  taken.add(username);
  users.push(
    await prisma.user.create({
      data: { username, displayName: `${first} ${last}`, bio: faker.person.bio().slice(0, 300), passwordHash, createdAt: daysAgo(faker.number.int({ min: 30, max: 90 })) },
    }),
  );
}
const guest = await prisma.user.upsert({
  where: { username: GUEST_USERNAME },
  update: {},
  create: { username: GUEST_USERNAME, displayName: "Guest", bio: "A shared account for looking around.", isGuest: true, passwordHash: await bcrypt.hash(faker.string.alphanumeric(40), 10) },
});

// Follows: mostly accepted, a few still waiting.
const follows = [];
for (const follower of users) {
  for (const following of faker.helpers.arrayElements(users.filter((user) => user.id !== follower.id), { min: 2, max: 5 })) {
    follows.push({ followerId: follower.id, followingId: following.id, status: faker.number.int(9) < 8 ? "ACCEPTED" : "PENDING" });
  }
}
for (const following of users.slice(0, 5)) follows.push({ followerId: guest.id, followingId: following.id, status: "ACCEPTED" });
follows.push({ followerId: users[6].id, followingId: guest.id, status: "PENDING" }); // a request for a guest to answer
await prisma.follow.createMany({ data: follows, skipDuplicates: true });

// Posts, oldest first so the newest get the highest ids.
const drafts = [];
for (const author of users) {
  for (let i = 0; i < faker.number.int({ min: 2, max: 5 }); i++) {
    drafts.push({ authorId: author.id, body: faker.helpers.arrayElement([faker.hacker.phrase(), faker.company.catchPhrase(), faker.lorem.sentences({ min: 1, max: 3 })]), createdAt: daysAgo(faker.number.float({ min: 0.1, max: 25 })) });
  }
}
drafts.sort((a, b) => a.createdAt - b.createdAt);
await prisma.post.createMany({ data: drafts });
const posts = await prisma.post.findMany();

// Likes and comments
const likes = [];
const comments = [];
for (const post of posts) {
  for (const user of faker.helpers.arrayElements(users, { min: 0, max: 6 })) likes.push({ userId: user.id, postId: post.id });
  for (const user of faker.helpers.arrayElements(users, { min: 0, max: 3 })) {
    comments.push({ postId: post.id, authorId: user.id, body: faker.lorem.sentence(), createdAt: new Date(post.createdAt.getTime() + faker.number.int({ min: 60_000, max: 7_200_000 })) });
  }
}
await prisma.like.createMany({ data: likes, skipDuplicates: true });
comments.sort((a, b) => a.createdAt - b.createdAt);
await prisma.comment.createMany({ data: comments });

console.log(`Added ${users.length} people, ${posts.length} posts, ${follows.length} follows, ${likes.length} likes and ${comments.length} comments.`);
console.log(`Log in as ${users[0].username} with the password password-for-demo, or use the guest button.`);
await prisma.$disconnect();
