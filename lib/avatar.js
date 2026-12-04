// Profile pictures drawn by the app itself: a five by five pattern that is
// the same left and right, made from a hash of the username and a number.
// Nothing is uploaded and no outside service is asked, so no email or
// address ever leaves the site.
import { createHash } from "node:crypto";

export function avatarSvg(username, seed = 0) {
  const hash = createHash("sha256").update(`${username}:${seed}`).digest();
  const hue = ((hash[0] << 8) | hash[1]) % 360;
  const cells = [];
  // Fifteen bits fill the left three columns. The right two mirror them.
  for (let row = 0; row < 5; row++) {
    for (let column = 0; column < 3; column++) {
      const bit = (hash[2 + Math.floor((row * 3 + column) / 8)] >> ((row * 3 + column) % 8)) & 1;
      if (!bit) continue;
      cells.push(`<rect x="${column}" y="${row}" width="1" height="1"/>`);
      if (column < 2) cells.push(`<rect x="${4 - column}" y="${row}" width="1" height="1"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 7 7" width="140" height="140"><rect x="-1" y="-1" width="7" height="7" fill="#142024"/><g fill="hsl(${hue} 75% 68%)" shape-rendering="crispEdges">${cells.join("")}</g></svg>`;
}

export const avatarUrl = (user) => `/avatars/${user.username}/${user.avatarSeed}.svg`;
