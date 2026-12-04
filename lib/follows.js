// How the logged in user stands with each of a list of other users.
//
//   mine    the state of my follow of them: null, "PENDING" or "ACCEPTED"
//   theirs  the state of their follow of me
export async function relationsFor(prisma, meId, userIds) {
  const rows = await prisma.follow.findMany({
    where: { OR: [{ followerId: meId, followingId: { in: userIds } }, { followingId: meId, followerId: { in: userIds } }] },
  });
  const relations = new Map(userIds.map((id) => [id, { mine: null, theirs: null }]));
  for (const row of rows) {
    if (row.followerId === meId) relations.get(row.followingId).mine = row.status;
    else relations.get(row.followerId).theirs = row.status;
  }
  return relations;
}

// The ids of everyone whose posts belong in my feed: me, and the people
// who have accepted my follow request.
export async function feedAuthorIds(prisma, meId) {
  const rows = await prisma.follow.findMany({ where: { followerId: meId, status: "ACCEPTED" }, select: { followingId: true } });
  return [meId, ...rows.map((row) => row.followingId)];
}
