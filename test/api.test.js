import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import Profile from '../models/Profile.js';

// These HTTP integration tests use test-only credentials and stub database
// calls. They do not require Atlas, a real .env file or external APIs.
const SECRET = 'job-portal-local-test-secret-not-for-production';
const candidateId = new mongoose.Types.ObjectId();
const jobId = new mongoose.Types.ObjectId();
const candidate = {
  _id: candidateId,
  role: 'candidate',
  name: 'Test Candidate',
  email: 'candidate@example.test',
  resume: 'https://example.test/resume.pdf',
  phone: '5551234567',
  address: 'Test City',
};
let server;
let baseUrl;
let oldSecret;

before(async () => {
  oldSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (oldSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = oldSecret;
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
});

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = { Connection: 'close' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token !== undefined) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(baseUrl + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}

function candidateToken() {
  return jwt.sign({ id: candidateId.toString() }, SECRET, { expiresIn: '5m' });
}

function mockCandidate(t) {
  // A Mongoose query supports both await and .select().
  t.mock.method(User, 'findById', () => ({
    select: async () => candidate,
    then: (resolve, reject) => Promise.resolve(candidate).then(resolve, reject),
  }));
}

test('GET / welcomes clients', async () => {
  const response = await request('/');
  assert.equal(response.status, 200);
  assert.equal(response.data.status, 'running');
});

test('health endpoint reports a disconnected database', async () => {
  const response = await request('/api/health');
  assert.equal(response.status, 503);
  assert.equal(response.data.database, 'disconnected');
});

test('login rejects missing credentials before querying a database', async () => {
  const response = await request('/api/auth/login', {
    method: 'POST', body: { email: 'candidate@example.test' },
  });
  assert.equal(response.status, 400);
  assert.match(response.data.message, /provide email and password/i);
});

test('login normalizes email and returns a signed JWT', async (t) => {
  t.mock.method(User, 'findOne', async (query) => {
    assert.equal(query.email, candidate.email);
    return { ...candidate, matchPassword: async (password) => password === 'test-password' };
  });
  const response = await request('/api/auth/login', {
    method: 'POST',
    body: { email: '  CANDIDATE@EXAMPLE.TEST  ', password: 'test-password' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.role, 'candidate');
  assert.equal(jwt.verify(response.data.token, SECRET).id, candidateId.toString());
  assert.equal('password' in response.data, false);
});

test('login rejects an incorrect password', async (t) => {
  t.mock.method(User, 'findOne', async () => ({
    ...candidate, matchPassword: async () => false,
  }));
  const response = await request('/api/auth/login', {
    method: 'POST', body: { email: candidate.email, password: 'wrong' },
  });
  assert.equal(response.status, 401);
  assert.match(response.data.message, /incorrect password/i);
});

test('protected routes reject missing and invalid bearer tokens', async () => {
  for (const token of [undefined, 'null', 'invalid.token.value']) {
    const response = await request('/api/auth/me', { token });
    assert.equal(response.status, 401);
  }
});

test('candidate cannot publish recruiter-only jobs', async (t) => {
  mockCandidate(t);
  const response = await request('/api/jobs', {
    method: 'POST', body: { title: 'Forbidden' }, token: candidateToken(),
  });
  assert.equal(response.status, 403);
  assert.match(response.data.message, /not authorized/i);
});

test('invalid job ID returns 404 without a database query', async () => {
  const response = await request('/api/jobs/not-an-object-id');
  assert.equal(response.status, 404);
});

test('duplicate job applications are rejected before a new write', async (t) => {
  mockCandidate(t);
  t.mock.method(Job, 'findById', async () => ({ _id: jobId }));
  t.mock.method(Application, 'findOne', async () => ({ _id: new mongoose.Types.ObjectId() }));
  const create = t.mock.method(Application, 'create', async () => {
    throw new Error('Must not create a duplicate application');
  });
  const response = await request('/api/apply/' + jobId, {
    method: 'POST', body: { resume: candidate.resume }, token: candidateToken(),
  });
  assert.equal(response.status, 400);
  assert.match(response.data.message, /already applied/i);
  assert.equal(create.mock.callCount(), 0);
});

test('valid application persists contact fields and returns 201', async (t) => {
  mockCandidate(t);
  t.mock.method(Job, 'findById', async () => ({ _id: jobId }));
  t.mock.method(Application, 'findOne', async () => null);
  t.mock.method(Profile, 'findOne', async () => null);
  t.mock.method(Application, 'create', async (data) => {
    assert.equal(data.jobId, jobId.toString());
    assert.equal(data.candidateId.toString(), candidateId.toString());
    assert.equal(data.resume, candidate.resume);
    assert.equal(data.fullName, candidate.name);
    assert.equal(data.email, candidate.email);
    assert.equal(data.phone, candidate.phone);
    assert.equal(data.coverNote, 'Interested in this role');
    return { ...data, status: 'applied' };
  });
  const response = await request('/api/apply/' + jobId, {
    method: 'POST',
    body: { resume: candidate.resume, coverNote: 'Interested in this role' },
    token: candidateToken(),
  });
  assert.equal(response.status, 201);
  assert.equal(response.data.status, 'applied');
  assert.equal(response.data.coverNote, 'Interested in this role');
});


test('job search applies keyword, location and experience filters', async (t) => {
  const find = t.mock.method(Job, 'find', (query) => {
    const encoded = JSON.stringify(query);
    assert.ok(encoded.includes('React'));
    assert.ok(encoded.includes('pune'));
    assert.ok(encoded.includes('fresher'));
    return { sort: () => ({ populate: async () => [{ title: 'React Developer' }] }) };
  });
  const response = await request('/api/jobs?search=React&location=Pune&experience=fresher');
  assert.equal(response.status, 200);
  assert.equal(response.data[0].title, 'React Developer');
  assert.equal(find.mock.callCount(), 1);
});

test('recruiter can retrieve applications for their own jobs', async (t) => {
  const recruiter = { _id: new mongoose.Types.ObjectId(), role: 'recruiter' };
  const token = jwt.sign({ id: recruiter._id.toString() }, SECRET, { expiresIn: '5m' });
  t.mock.method(User, 'findById', () => ({ select: async () => recruiter }));
  t.mock.method(Job, 'find', (query) => {
    assert.equal(query.createdBy.toString(), recruiter._id.toString());
    return { select: async () => [{ _id: jobId }] };
  });
  t.mock.method(Application, 'find', (query) => {
    assert.equal(query.jobId.$in[0].toString(), jobId.toString());
    const result = {
      populate: () => result,
      sort: async () => [{ status: 'applied' }],
    };
    return result;
  });
  const response = await request('/api/applications/my', { token });
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, [{ status: 'applied' }]);
});
