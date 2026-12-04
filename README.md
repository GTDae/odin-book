# Kuier

A small social site, built for
[The Odin Project's Odin-Book project](https://www.theodinproject.com/lessons/node-path-nodejs-odin-book).
Kuier is Afrikaans for visiting someone. It is its own small site and does
not copy the look of any real one.

![A feed of posts in the Kuier social site, each with its author, likes and comments](docs/screenshot.jpg)

## What it does

- **Sign in to see anything.** A visitor can reach only the log in and sign
  up pages. Login is a username and password through Passport's local
  strategy, with the session kept in PostgreSQL.
- **Follow requests.** Following starts as a request. The other person
  accepts or declines it on their Requests page. It can be cancelled, and
  an accepted follow can be undone.
- **Posts,** in text, up to 1000 characters.
- **Likes.** One a person for each post. Pressing again takes it back.
- **Comments** on any post.
- **Every post shows** its content, author, likes and comments.
- **The feed** is the recent posts from you and the people you follow,
  twenty at a time.
- **Profiles** with a display name, a bio, a picture and the person's posts.
- **A People page** lists everyone, each with the button that fits: Follow,
  Cancel request, Unfollow, or Accept and Decline.

### Extra credit

- **Guest sign in.** "Look around as a guest" logs a visitor in to one
  shared account with no sign up. It can post, like and follow, but cannot
  change its profile, and cannot be logged in to with a password.
- **Updating the profile photo,** in this project's own way (below).

Not built: images in posts, real time updates, notifications, chat.

## Profile pictures

The brief suggests Gravatar. That would need an email address from every
user and would send a hash of it to an outside service from every visitor's
browser. Kuier draws its own pictures: a five by five pattern made from a
hash of the username, served as SVG by the app. "Draw a new picture" on the
profile page changes the pattern. Nothing is uploaded and nothing leaves
the site.

## Design decisions

- **A follow is one row** with a status, `PENDING` or `ACCEPTED`. Only the
  person asked can accept it: the row is looked up with their id as the one
  being followed.
- **Following is one way.** Accepting a request does not follow back.
- **Profiles and single posts can be seen by anyone logged in.** Following
  decides what is in your feed, not what you may look at.
- **Forged form posts are refused twice over:** the session cookie is
  `SameSite=Lax`, and a POST whose `Origin` header names another site gets
  a 403.
- **Redirects back** after a like or follow only accept a path on this site.
- **Everything a user writes is escaped** by the templates.

## Running it

It needs a PostgreSQL server.

```sh
npm install                  # also generates the Prisma client
createdb odin_book
cp .env.sample .env          # then fill it in
npx prisma migrate deploy
npm run seed                 # made up people and posts, from Faker
npm run dev                  # http://localhost:3000
npm test                     # 25 tests, in a database of their own
```

After seeding, use the guest button, or log in as any seeded person with
the password `password-for-demo`. The seed script prints one username.

Built with Express 5, EJS, Prisma 7, PostgreSQL, Passport and bcryptjs.

Not deployed yet.
