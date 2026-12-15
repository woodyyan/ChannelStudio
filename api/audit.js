'use strict';
const { json, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const gh = require('../lib/github');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['GET'])) return;
  if (!requireUser(req, res)) return;
  const slug = (req.query && req.query.slug) || new URL(req.url, 'http://x').searchParams.get('slug');
  return json(res, 200, {
    logs: await gh.readAudit(80),
    commits: slug ? (await gh.commits(slug)).map(c => ({
      sha: c.sha, message: c.commit && c.commit.message,
      at: c.commit && c.commit.author && c.commit.author.date,
      who: c.commit && c.commit.author && c.commit.author.name,
    })) : [],
  });
});
