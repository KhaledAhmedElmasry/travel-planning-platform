// System tests that close the Phase 6 blog gaps (F-t-blog-data-1, -2, -3, -6, -8, -9).
// Sources: Final_ SP1_Reviewed_Requirements UPDATED.xlsx sheet "Mandatory" rows BLG-02, BLG-03,
// BLG-08, BLG-09, BLG-10, BLG-12 and GEN-05 (page size 10), GEN-10 (hidden content), project
// description section 8.9. Messages that the sources do not give are labelled "not in source (Q0)".
import { Account, PNG, TestApp, unique } from '../support/harness';

describe('Blog gaps: paging, tag list visibility, author page, images, tag limits', () => {
  const t = new TestApp();
  let author: Account;
  beforeAll(async () => {
    await t.start();
    author = await t.user('Gap Author');
  });
  afterAll(() => t.stop());

  const post = async (
    account: Account,
    overrides: Record<string, unknown> = {},
  ) => {
    const res = await account.client.post('/api/posts', {
      title: `Post ${unique('p')}`,
      body: 'A long story about a trip.',
      status: 'published',
      ...overrides,
    });
    if (res.status !== 201) throw new Error(res.text);
    return res.body as { id: string; createdAt: string; [key: string]: any };
  };
  const ids = (body: any) => (body.items as any[]).map((p) => p.id as string);
  const hide = async (type: string, id: string) =>
    (await t.admin()).patch(`/api/admin/content/${type}/${id}/hide`, {
      reason: 'Reported',
    });

  describe('GEN-05 page size 10: BLG-02 blog list, BLG-03 my posts, BLG-08 tag list', () => {
    // source: BLG-02 "paginated list of published posts" + GEN-05 page size 10; with 11 posts
    // page 1 holds 10 and page 2 holds the 11th. Order inside a page: BLG-09 (no likes or
    // comments here, so newest first).
    it('BLG-02: GET /api/posts gives 10 posts on page 1 and the 11th on page 2', async () => {
      const word = unique('pagedlist');
      const created: string[] = [];
      for (let i = 0; i < 11; i++) {
        created.push((await post(author, { title: `${word} ${i}` })).id);
      }
      const newestFirst = [...created].reverse();
      const first = await t.guest().get('/api/posts', {
        query: { keyword: word },
      });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(ids(first.body)).toEqual(newestFirst.slice(0, 10));
      const second = await t.guest().get('/api/posts', {
        query: { keyword: word, page: 2 },
      });
      expect(second.body).toMatchObject({
        page: 2,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(ids(second.body)).toEqual([newestFirst[10]]);
    });

    // source: BLG-03 "paginated, page size 10" (GEN-05); drafts are listed too.
    it('BLG-03: GET /api/posts/mine gives 10 rows on page 1 and the 11th on page 2, drafts included', async () => {
      const writer = await t.user('Paging Writer');
      const created: string[] = [];
      for (let i = 0; i < 11; i++) {
        created.push(
          (
            await post(writer, {
              title: `Mine ${i}`,
              status: i % 2 === 0 ? 'draft' : 'published',
            })
          ).id,
        );
      }
      const first = await writer.client.get('/api/posts/mine');
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(first.body.items).toHaveLength(10);
      const second = await writer.client.get('/api/posts/mine', {
        query: { page: 2 },
      });
      expect(second.body).toMatchObject({
        page: 2,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(second.body.items).toHaveLength(1);
      expect([...ids(first.body), ...ids(second.body)].sort()).toEqual(
        [...created].sort(),
      );
    });

    // source: BLG-08 "tags are clickable to list matching posts" (lists are paginated, GEN-05).
    it('BLG-08: GET /api/tags/:tag/posts gives 10 posts on page 1 and the 11th on page 2', async () => {
      const tag = unique('pg').toLowerCase().slice(0, 25);
      const created: string[] = [];
      for (let i = 0; i < 11; i++) {
        created.push((await post(author, { tags: [tag] })).id);
      }
      const newestFirst = [...created].reverse();
      const first = await t.guest().get(`/api/tags/${tag}/posts`);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(ids(first.body)).toEqual(newestFirst.slice(0, 10));
      const second = await t
        .guest()
        .get(`/api/tags/${tag}/posts`, { query: { page: 2 } });
      expect(second.body).toMatchObject({ page: 2, total: 11 });
      expect(ids(second.body)).toEqual([newestFirst[10]]);
    });
  });

  describe('BLG-08 tag list shows published, visible posts only (GEN-10)', () => {
    // source: BLG-08 "clicking a tag lists matching (published) posts"; BLG-02 "hidden post
    // (GEN-10) not visible to others".
    it('GET /api/tags/:tag/posts leaves out a draft and a hidden post with the same tag', async () => {
      const tag = unique('vis').toLowerCase().slice(0, 25);
      const live = await post(author, { tags: [tag] });
      const draft = await post(author, { tags: [tag], status: 'draft' });
      const hidden = await post(author, { tags: [tag] });
      expect((await hide('post', hidden.id)).status).toBe(200);
      const res = await t.guest().get(`/api/tags/${tag}/posts`);
      expect(res.status).toBe(200);
      expect(ids(res.body)).toEqual([live.id]);
      expect(res.body.total).toBe(1);
      expect(ids(res.body)).not.toContain(draft.id);
      // The same filter on the blog list (BLG-02 "filterable by tag").
      const list = await t.guest().get('/api/posts', { query: { tag } });
      expect(ids(list.body)).toEqual([live.id]);
    });
  });

  describe('BLG-12 public author page leaves out hidden content (GEN-10)', () => {
    // source: BLG-12 "name, join date, published posts and public itineraries"; "Hidden content
    // (GEN-10) not shown to others".
    it('a hidden post and a hidden public itinerary are not on the author page', async () => {
      const writer = await t.user('Hide Target');
      const shown = await post(writer, { title: 'Still shown' });
      const hiddenPost = await post(writer, { title: 'Hidden post' });
      const trip = async (title: string) => {
        const created = await writer.client.post('/api/itineraries', {
          title,
          countryCodes: ['EG'],
          startDate: '2030-01-01',
        });
        await writer.client.patch(`/api/itineraries/${created.body.id}`, {
          visibility: 'public',
        });
        return created.body.id as string;
      };
      const shownTrip = await trip('Shown trip');
      const hiddenTrip = await trip('Hidden trip');
      expect((await hide('post', hiddenPost.id)).status).toBe(200);
      expect((await hide('itinerary', hiddenTrip)).status).toBe(200);
      const res = await t.guest().get(`/api/authors/${writer.id}`);
      expect(res.status).toBe(200);
      expect(ids(res.body.posts)).toEqual([shown.id]);
      expect(res.body.posts.total).toBe(1);
      expect(
        (res.body.itineraries.items as any[]).map((i) => [i.id, i.title]),
      ).toEqual([[shownTrip, 'Shown trip']]);
      expect(res.body.itineraries.total).toBe(1);
    });
  });

  describe('BLG-09 search result row date', () => {
    // source: BLG-09 "showing title, author, date and excerpt".
    it('the date of a result is the date the post was created', async () => {
      const word = unique('datecheck');
      const created = await post(author, { title: word });
      const res = await t
        .guest()
        .get('/api/posts', { query: { keyword: word } });
      expect(ids(res.body)).toEqual([created.id]);
      expect(res.body.items[0].date).toBe(created.createdAt);
    });
  });

  describe('BLG-08 tag length limit on edit', () => {
    // source: BLG-08 "up to 5 tags (max 30 characters each) ... edit them later";
    // "Tag of 30 characters accepted; 31 rejected".
    it('PATCH accepts a 30-character tag and rejects a 31-character tag, keeping the old tags', async () => {
      const mine = await post(author, { tags: ['kept'] });
      const path = `/api/posts/${mine.id}`;
      const tooLong = await author.client.patch(path, {
        tags: ['x'.repeat(31)],
      });
      expect(tooLong.status).toBe(400);
      expect((await t.guest().get(path)).body.tags).toEqual(['kept']);
      const ok = await author.client.patch(path, { tags: ['x'.repeat(30)] });
      expect(ok.status).toBe(200);
      expect(ok.body.tags).toEqual(['x'.repeat(30)]);
    });
  });

  describe('BLG-10 post images: malformed ids and 400 messages (messages not in source (Q0))', () => {
    const upload = (
      account: Account,
      postId: string,
      file?: { content: Buffer; filename: string; contentType: string },
    ) =>
      account.client.post(`/api/posts/${postId}/images`, undefined, {
        files: file ? [{ field: 'image', ...file }] : [],
        fields: { note: 'x' },
      });

    // not in source (Q0): status 400 and message, the same as every other id route
    // (ParseObjectIdPipe).
    it.each([
      ['delete', '/api/posts/not-an-id/images/665f1c2a9b1e8a00123400ff'],
      ['delete', '/api/posts/665f1c2a9b1e8a00123400ff/images/not-an-id'],
    ] as const)('a malformed id answers 400: %s %s', async (method, path) => {
      const res = await author.client[method](path);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        statusCode: 400,
        error: 'BAD_REQUEST',
        message:
          "Invalid ObjectId: 'not-an-id' is not a valid MongoDB ObjectId",
        path,
      });
    });

    it('POST with a malformed post id answers 400 (Q0)', async () => {
      const res = await upload(author, 'not-an-id', {
        content: PNG,
        filename: 'a.png',
        contentType: 'image/png',
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "Invalid ObjectId: 'not-an-id' is not a valid MongoDB ObjectId",
      );
    });

    it('POST without a file answers 400 "image is required" (Q0)', async () => {
      const mine = await post(author);
      const res = await upload(author, mine.id);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        statusCode: 400,
        error: 'BAD_REQUEST',
        message: 'image is required',
      });
    });

    // source: BLG-10 / GEN-08 JPG or PNG, max 5 MB (the status); the text is Q0.
    it('POST of a non-image answers 400 with the shared GEN-08 message (Q0)', async () => {
      const mine = await post(author);
      const res = await upload(author, mine.id, {
        content: Buffer.from('%PDF-1.4'),
        filename: 'a.pdf',
        contentType: 'application/pdf',
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'The image must be a JPG or PNG image of at most 5 MB.',
      );
    });

    // source: BLG-10 "up to 5 images"; the message text is Q0.
    it('the 6th image answers 400 with the image-limit message (Q0)', async () => {
      const mine = await post(author);
      for (let i = 0; i < 5; i++) {
        expect(
          (
            await upload(author, mine.id, {
              content: PNG,
              filename: 'a.png',
              contentType: 'image/png',
            })
          ).status,
        ).toBe(201);
      }
      const sixth = await upload(author, mine.id, {
        content: PNG,
        filename: 'a.png',
        contentType: 'image/png',
      });
      expect(sixth.status).toBe(400);
      expect(sixth.body.message).toBe(
        'Not JPG/PNG, larger than 5 MB, or the post already has 5 images.',
      );
    });
  });
});
