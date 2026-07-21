const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/config");
const auth = require("../src/middleware/rapidapi-auth");

// The middleware reads config.rapidApiProxySecret at call time, so we can
// toggle it per test without reloading modules.
afterEach(() => {
  config.rapidApiProxySecret = null;
});

function run(headerValue) {
  const req = {
    get(name) {
      return name.toLowerCase() === "x-rapidapi-proxy-secret"
        ? headerValue
        : undefined;
    },
  };
  const result = { status: 200, body: null, nextCalled: false };
  const res = {
    status(c) {
      result.status = c;
      return this;
    },
    json(b) {
      result.body = b;
      return this;
    },
  };
  auth(req, res, () => {
    result.nextCalled = true;
  });
  return result;
}

test("gate disabled when no secret configured -> passes", () => {
  config.rapidApiProxySecret = null;
  const r = run(undefined);
  assert.equal(r.nextCalled, true);
});

test("correct secret -> passes", () => {
  config.rapidApiProxySecret = "s3cr3t-value";
  const r = run("s3cr3t-value");
  assert.equal(r.nextCalled, true);
});

test("missing header -> 403", () => {
  config.rapidApiProxySecret = "s3cr3t-value";
  const r = run(undefined);
  assert.equal(r.nextCalled, false);
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, "forbidden");
});

test("wrong secret -> 403", () => {
  config.rapidApiProxySecret = "s3cr3t-value";
  const r = run("not-the-secret");
  assert.equal(r.nextCalled, false);
  assert.equal(r.status, 403);
});
