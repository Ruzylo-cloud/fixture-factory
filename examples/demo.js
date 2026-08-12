const { define, sequence, pick, ref } = require("../dist/index.js");

function makeFactories() {
  const userFactory = define(
    "user",
    {
      id: sequence((i) => `user-${i}`),
      name: pick(["Alice", "Bob", "Cara", "Dev"]),
      role: "member",
    },
    { seed: 42 }
  );

  userFactory.trait("admin", { role: "admin" });

  const postFactory = define(
    "post",
    {
      id: sequence((i) => `post-${i}`),
      title: sequence((i) => `Post number ${i}`),
      author: ref(userFactory),
      published: false,
    },
    { seed: 7 }
  );

  postFactory.trait("published", { published: true });
  postFactory.afterBuild((post) => {
    post.slug = post.title.toLowerCase().replace(/\s+/g, "-");
    return post;
  });

  return { userFactory, postFactory };
}

const { userFactory, postFactory } = makeFactories();

console.log("--- Basic build ---");
const user1 = userFactory.build();
console.log(user1);
if (user1.id !== "user-1") throw new Error("demo assertion failed: expected sequence to start at 1");

console.log("\n--- Trait: admin ---");
const admin = userFactory.build(undefined, { traits: ["admin"] });
console.log(admin);
if (admin.role !== "admin") throw new Error("demo assertion failed: expected admin trait to override role");

console.log("\n--- buildList ---");
const users = userFactory.buildList(3);
console.log(users);
if (users.length !== 3) throw new Error("demo assertion failed: expected 3 users");

console.log("\n--- Post with ref() to user, trait, and afterBuild hook ---");
const post = postFactory.build(undefined, { traits: ["published"] });
console.log(post);
if (!post.author || typeof post.author.id !== "string") {
  throw new Error("demo assertion failed: expected ref() to resolve a nested user fixture");
}
if (post.published !== true) throw new Error("demo assertion failed: expected published trait applied");
if (!post.slug) throw new Error("demo assertion failed: expected afterBuild hook to set slug");

console.log("\n--- Seeded determinism: two independent factories, same seed ---");
const runA = makeFactories();
const runB = makeFactories();
const listA = runA.userFactory.buildList(5);
const listB = runB.userFactory.buildList(5);
console.log("Run A:", listA);
console.log("Run B:", listB);
console.log("Deep equal:", JSON.stringify(listA) === JSON.stringify(listB));
if (JSON.stringify(listA) !== JSON.stringify(listB)) {
  throw new Error("demo assertion failed: same-seed runs should be identical");
}

console.log("\nDemo assertions passed.");
