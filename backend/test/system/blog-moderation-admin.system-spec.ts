// System tests: blog, comments, likes, tags, reports and moderation, administration of accounts
// and providers, the audit log and in-app notifications.
// Expected results come from the Excel sheet "Mandatory" (row in brackets) and the project
// description sections 6.1, 6.6, 6.7, 8.2 and 8.9.
import { spawnSync } from 'child_process';
import { join } from 'path';
import { Account, PASSWORD, PNG, TestApp, unique } from '../support/harness';
import {
  airlineWithModerator,
  hotelWithModerator,
  notifications,
} from '../support/scenarios';

describe('Blog, moderation and administration', () => {
  const t = new TestApp();
  let author: Account;
  let reader: Account;
  beforeAll(async () => {
    await t.start();
    author = await t.user('Amira Author');
    reader = await t.user('Ramy Reader');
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
    return res.body as { id: string; title: string; [key: string]: any };
  };
  const detail = (id: string, client = t.guest()) =>
    client.get(`/api/posts/${id}`);
  const listed = async (query: Record<string, string | number>) =>
    ((await t.guest().get('/api/posts', { query })).body.items as any[]).map(
      (p) => p.id as string,
    );
  const comment = async (account: Account, postId: string, text: string) => {
    const res = await account.client.post(`/api/posts/${postId}/comments`, {
      text,
    });
    if (res.status !== 201) throw new Error(res.text);
    const comments = (await detail(postId, account.client)).body
      .comments as any[];
    return comments.find((c) => c.text === text) as { id: string };
  };

  describe('BLG-01 create (Mandatory row 74), BLG-03 my posts (row 76), BLG-04 edit/delete (row 77)', () => {
    it('creates a post with a required title and body, saved as Draft or Published', async () => {
      const res = await author.client.post('/api/posts', {
        title: 'Cairo in 3 days',
        body: 'Day one...',
        status: 'draft',
        tags: ['Egypt', 'city'],
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        title: 'Cairo in 3 days',
        body: 'Day one...',
        status: 'draft',
        author: { id: author.id, name: 'Amira Author' },
        likeCount: 0,
        commentCount: 0,
      });
      for (const broken of [
        { title: '' },
        { body: '' },
        { status: 'archived' },
        { status: undefined },
      ]) {
        const bad = await author.client.post('/api/posts', {
          title: 'T',
          body: 'B',
          status: 'draft',
          ...broken,
        });
        expect(bad.status).toBe(400);
      }
      expect(
        (
          await t
            .guest()
            .post('/api/posts', { title: 'T', body: 'B', status: 'draft' })
        ).status,
      ).toBe(401);
    });

    it('a draft is visible to its author only; published posts appear in the blog and in search', async () => {
      const title = `Hidden gem ${unique('g')}`;
      const draft = await post(author, { title, status: 'draft' });
      expect((await detail(draft.id)).status).toBe(404);
      expect((await detail(draft.id, reader.client)).status).toBe(404);
      expect((await detail(draft.id, author.client)).status).toBe(200);
      expect(await listed({ keyword: title })).toEqual([]);
      const published = await author.client.patch(`/api/posts/${draft.id}`, {
        status: 'published',
      });
      expect(published.status).toBe(200);
      expect((await detail(draft.id)).status).toBe(200);
      expect(await listed({ keyword: title })).toEqual([draft.id]);
    });

    it('BLG-03: lists own posts including drafts with title, status, date, like count and comment count', async () => {
      const writer = await t.user('Wael Writer');
      const draft = await post(writer, { title: 'My draft', status: 'draft' });
      const live = await post(writer, { title: 'My live post' });
      await reader.client.post(`/api/posts/${live.id}/like`);
      await comment(reader, live.id, 'Nice');
      const res = await writer.client.get('/api/posts/mine');
      expect(res.status).toBe(200);
      const rows = Object.fromEntries(
        (res.body.items as any[]).map((p) => [p.id, p]),
      );
      expect(rows[draft.id]).toMatchObject({
        title: 'My draft',
        status: 'draft',
        likeCount: 0,
        commentCount: 0,
      });
      expect(rows[live.id]).toMatchObject({
        title: 'My live post',
        status: 'published',
        likeCount: 1,
        commentCount: 1,
      });
      expect(new Date(rows[live.id].date as string).getTime()).toBeGreaterThan(
        Date.now() - 600_000,
      );
      expect(
        (await reader.client.get('/api/posts/mine')).body.items.map(
          (p: any) => p.id,
        ),
      ).not.toContain(draft.id);
      expect((await t.guest().get('/api/posts/mine')).status).toBe(401);
    });

    it('BLG-04, BLG-08: edits of the same post sent at the same moment never fail with a server error', async () => {
      const mine = await post(author, { tags: ['start'] });
      const results = await Promise.all(
        ['a', 'b', 'c', 'd', 'e'].map((tag) =>
          author.client.patch(`/api/posts/${mine.id}`, {
            title: `Title ${tag}`,
            tags: [tag, `${tag}2`],
          }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      // The stored post is exactly one of the edits that were sent.
      const shown = (await detail(mine.id)).body;
      const tag = (shown.title as string).slice(-1);
      expect(shown.tags).toEqual([tag, `${tag}2`]);
    });

    it('BLG-04: only the author edits and deletes a post', async () => {
      const mine = await post(author);
      expect(
        (
          await reader.client.patch(`/api/posts/${mine.id}`, {
            title: 'Hacked',
          })
        ).status,
      ).toBe(403);
      expect((await reader.client.delete(`/api/posts/${mine.id}`)).status).toBe(
        403,
      );
      expect((await t.guest().delete(`/api/posts/${mine.id}`)).status).toBe(
        401,
      );
      const edited = await author.client.patch(`/api/posts/${mine.id}`, {
        title: 'Edited title',
        body: 'Edited body',
      });
      expect(edited.status).toBe(200);
      expect((await detail(mine.id)).body).toMatchObject({
        title: 'Edited title',
        body: 'Edited body',
      });
      expect(
        (await author.client.patch(`/api/posts/${mine.id}`, { title: '' }))
          .status,
      ).toBe(400);
      expect((await author.client.delete(`/api/posts/${mine.id}`)).status).toBe(
        204,
      );
      expect((await detail(mine.id)).status).toBe(404);
    });
  });

  describe('BLG-02 browse and open (row 75), BLG-08 tags (row 81), BLG-09 search (row 82)', () => {
    it('the post page shows title, author, date, body, tags, images, like count and comments', async () => {
      const mine = await post(author, {
        title: 'Full page',
        body: 'Body text',
        tags: ['food'],
      });
      await reader.client.post(`/api/posts/${mine.id}/like`);
      await comment(reader, mine.id, 'First!');
      const res = await detail(mine.id);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        title: 'Full page',
        body: 'Body text',
        author: { id: author.id, name: 'Amira Author' },
        tags: ['food'],
        images: [],
        likeCount: 1,
      });
      expect(new Date(res.body.date as string).getTime()).toBeGreaterThan(
        Date.now() - 600_000,
      );
      expect(
        (res.body.comments as any[]).map((c) => [c.text, c.author.name]),
      ).toEqual([['First!', 'Ramy Reader']]);
    });

    it('BLG-08: up to 5 tags of at most 30 characters, editable, and clickable to list matching posts', async () => {
      const tag = unique('tag');
      const base = { title: 'T', body: 'B', status: 'published' };
      expect(
        (
          await author.client.post('/api/posts', {
            ...base,
            tags: ['a', 'b', 'c', 'd', 'e', 'f'],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await author.client.post('/api/posts', {
            ...base,
            tags: ['x'.repeat(31)],
          })
        ).status,
      ).toBe(400);
      const five = await author.client.post('/api/posts', {
        ...base,
        tags: [tag, 'b', 'c', 'd', 'x'.repeat(30)],
      });
      expect(five.status).toBe(201);
      const byTag = async () =>
        (
          (await t.guest().get(`/api/tags/${tag}/posts`)).body.items as any[]
        ).map((p) => p.id);
      expect(await byTag()).toEqual([five.body.id]);
      expect(await listed({ tag })).toEqual([five.body.id]);
      // Tags are searchable.
      expect(await listed({ keyword: tag })).toEqual([five.body.id]);
      // Edited later.
      expect(
        (
          await author.client.patch(`/api/posts/${five.body.id}`, {
            tags: ['other'],
          })
        ).status,
      ).toBe(200);
      expect(await byTag()).toEqual([]);
      expect(
        (
          await author.client.patch(`/api/posts/${five.body.id}`, {
            tags: ['1', '2', '3', '4', '5', '6'],
          })
        ).status,
      ).toBe(400);
    });

    it('BLG-09: searches title, tags or author name; orders by likes + comments, newest first on a tie', async () => {
      const word = unique('zanzibar');
      const writer = await t.user(`Karim ${word}`);
      const likers = [await t.user(), await t.user()];
      const quiet = await post(author, {
        title: `${word} quiet`,
        body: 'x'.repeat(500),
      });
      const popular = await post(author, { title: `${word} popular` });
      const tied = await post(author, { title: `${word} tied` });
      const byName = await post(writer, { title: 'Unrelated title' });
      // popular: 2 likes + 1 comment = 3. quiet and tied: 1 each. byName: 0.
      for (const liker of likers)
        await liker.client.post(`/api/posts/${popular.id}/like`);
      await comment(reader, popular.id, 'Great');
      await reader.client.post(`/api/posts/${quiet.id}/like`);
      await comment(reader, tied.id, 'Hm');
      const res = await t
        .guest()
        .get('/api/posts', { query: { keyword: word.toUpperCase() } });
      expect((res.body.items as any[]).map((p) => p.id)).toEqual([
        popular.id,
        tied.id,
        quiet.id,
        byName.id,
      ]);
      const row = (res.body.items as any[]).find((p) => p.id === quiet.id);
      expect(row).toMatchObject({
        title: `${word} quiet`,
        author: { name: 'Amira Author' },
      });
      expect(row.date).toBeDefined();
      expect(row.excerpt.length).toBeGreaterThan(0);
      expect(row.excerpt.length).toBeLessThan(500);
      const none = await t
        .guest()
        .get('/api/posts', { query: { keyword: unique('nothinghere') } });
      expect(none.status).toBe(200);
      expect(none.body).toMatchObject({ items: [], total: 0 });
    });
  });

  describe('BLG-05 comments (row 78), BLG-07 own comments (row 80), BLG-06 likes (row 79)', () => {
    it('comments are non-empty, at most 500 characters and shown in chronological order', async () => {
      const mine = await post(author);
      const path = `/api/posts/${mine.id}/comments`;
      expect((await reader.client.post(path, { text: '' })).status).toBe(400);
      expect((await reader.client.post(path, { text: '   ' })).status).toBe(
        400,
      );
      expect(
        (await reader.client.post(path, { text: 'x'.repeat(501) })).status,
      ).toBe(400);
      expect((await t.guest().post(path, { text: 'Hi' })).status).toBe(401);
      await comment(reader, mine.id, 'one');
      await comment(author, mine.id, 'two');
      expect(
        (await reader.client.post(path, { text: 'x'.repeat(500) })).status,
      ).toBe(201);
      const comments = (await detail(mine.id)).body.comments as any[];
      expect(comments.map((c) => c.text.slice(0, 3))).toEqual([
        'one',
        'two',
        'xxx',
      ]);
      // Only on published posts.
      const draft = await post(author, { status: 'draft' });
      expect(
        (
          await author.client.post(`/api/posts/${draft.id}/comments`, {
            text: 'note',
          })
        ).status,
      ).toBe(404);
    });

    it('BLG-07: a user edits and deletes own comments only', async () => {
      const mine = await post(author);
      const c = await comment(reader, mine.id, 'original');
      expect(
        (
          await author.client.patch(`/api/comments/${c.id}`, {
            text: 'changed by another',
          })
        ).status,
      ).toBe(403);
      expect((await author.client.delete(`/api/comments/${c.id}`)).status).toBe(
        403,
      );
      const edited = await reader.client.patch(`/api/comments/${c.id}`, {
        text: 'edited',
      });
      expect(edited.status).toBe(200);
      expect(edited.body.text).toBe('edited');
      expect(
        (
          await reader.client.patch(`/api/comments/${c.id}`, {
            text: 'x'.repeat(501),
          })
        ).status,
      ).toBe(400);
      expect((await reader.client.delete(`/api/comments/${c.id}`)).status).toBe(
        204,
      );
      expect((await detail(mine.id)).body.comments).toEqual([]);
      expect(
        (await author.client.get('/api/posts/mine')).body.items.find(
          (p: any) => p.id === mine.id,
        ).commentCount,
      ).toBe(0);
    });

    it('BLG-06: a user likes a post once and can remove the like; the count follows', async () => {
      const mine = await post(author);
      const like = await reader.client.post(`/api/posts/${mine.id}/like`);
      expect(like.status).toBe(201);
      expect(like.body).toEqual({ likeCount: 1 });
      expect(
        (await reader.client.post(`/api/posts/${mine.id}/like`)).status,
      ).toBe(409);
      expect(
        (await author.client.post(`/api/posts/${mine.id}/like`)).body,
      ).toEqual({ likeCount: 2 });
      expect((await detail(mine.id)).body.likeCount).toBe(2);
      const unlike = await reader.client.delete(`/api/posts/${mine.id}/like`);
      expect(unlike.status).toBe(200);
      expect(unlike.body).toEqual({ likeCount: 1 });
      expect(
        (await reader.client.delete(`/api/posts/${mine.id}/like`)).status,
      ).toBe(404);
      expect((await t.guest().post(`/api/posts/${mine.id}/like`)).status).toBe(
        401,
      );
      // Five likes at the same moment from one user still count once.
      const eager = await t.user();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          eager.client.post(`/api/posts/${mine.id}/like`),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect((await detail(mine.id)).body.likeCount).toBe(2);
    });
  });

  describe('BLG-10 images (row 83), BLG-12 author page (row 84)', () => {
    it('the author attaches up to 5 JPG/PNG images and removes them', async () => {
      const mine = await post(author);
      const upload = (
        account: Account,
        content = PNG,
        filename = 'a.png',
        contentType = 'image/png',
      ) =>
        account.client.post(`/api/posts/${mine.id}/images`, undefined, {
          files: [{ field: 'image', content, filename, contentType }],
        });
      expect((await upload(reader)).status).toBe(403);
      expect(
        (
          await upload(
            author,
            Buffer.from('%PDF-1.4'),
            'a.pdf',
            'application/pdf',
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await upload(
            author,
            Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 1)]),
          )
        ).status,
      ).toBe(400);
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const res = await upload(author);
        expect(res.status).toBe(201);
        ids.push(res.body.id as string);
      }
      expect((await upload(author)).status).toBe(400);
      const images = (await detail(mine.id)).body.images as any[];
      expect(images).toHaveLength(5);
      expect(
        (await t.guest().get(images[0].url as string)).buffer.equals(PNG),
      ).toBe(true);
      expect(
        (await reader.client.delete(`/api/posts/${mine.id}/images/${ids[0]}`))
          .status,
      ).toBe(403);
      expect(
        (await author.client.delete(`/api/posts/${mine.id}/images/${ids[0]}`))
          .status,
      ).toBe(204);
      expect((await detail(mine.id)).body.images).toHaveLength(4);
      expect((await t.guest().get(images[0].url as string)).status).toBe(404);
    });

    // source: GEN-08 (Mandatory row 92) uploads outside the limits are rejected; the 20 MB upload
    // cap (413) that logos and hotel photos already have = not in source (Q0, F-payments-1).
    it('GEN-08: a post image over the 20 MB upload cap is cut off with 413, like logos and hotel photos (Q0)', async () => {
      const mine = await post(author);
      const res = await author.client.post(
        `/api/posts/${mine.id}/images`,
        undefined,
        {
          files: [
            {
              field: 'image',
              content: Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]),
              filename: 'huge.png',
              contentType: 'image/png',
            },
          ],
        },
      );
      expect(res.status).toBe(413);
    });

    it('the public author page shows name, join date, published posts and public itineraries', async () => {
      const writer = await t.user('Public Person');
      const live = await post(writer, { title: 'Seen by all' });
      await post(writer, { title: 'Still a draft', status: 'draft' });
      const trip = async (title: string, visibility: string) => {
        const created = await writer.client.post('/api/itineraries', {
          title,
          countryCodes: ['EG'],
          startDate: '2030-01-01',
        });
        await writer.client.patch(`/api/itineraries/${created.body.id}`, {
          visibility,
        });
        return created.body.id as string;
      };
      const shared = await trip('Shared trip', 'public');
      await trip('Secret trip', 'private');
      const res = await t.guest().get(`/api/authors/${writer.id}`);
      expect(res.status).toBe(200);
      expect(res.body.author).toMatchObject({
        id: writer.id,
        name: 'Public Person',
      });
      expect(
        new Date(res.body.author.createdAt as string).getTime(),
      ).toBeGreaterThan(Date.now() - 600_000);
      expect((res.body.posts.items as any[]).map((p) => p.id)).toEqual([
        live.id,
      ]);
      expect(
        (res.body.itineraries.items as any[]).map((i) => [i.id, i.title]),
      ).toEqual([[shared, 'Shared trip']]);
      expect(JSON.stringify(res.body)).not.toContain(writer.email);
      expect(
        (await t.guest().get('/api/authors/000000000000000000000000')).status,
      ).toBe(404);
    });

    it('ACC-12: after deactivation posts and public itineraries are hidden and comments show "Deleted user"', async () => {
      const leaver = await t.user('Leaving Soon');
      const word = unique('farewell');
      const own = await post(leaver, { title: word });
      const created = await leaver.client.post('/api/itineraries', {
        title: word,
        countryCodes: ['EG'],
        startDate: '2030-01-01',
      });
      await leaver.client.patch(`/api/itineraries/${created.body.id}`, {
        visibility: 'public',
      });
      const elsewhere = await post(author);
      await comment(leaver, elsewhere.id, 'I was here');
      expect((await leaver.client.delete('/api/users/me')).status).toBe(204);

      expect((await detail(own.id)).status).toBe(404);
      expect(await listed({ keyword: word })).toEqual([]);
      expect(
        (
          await t
            .guest()
            .get('/api/itineraries/public/search', { query: { keyword: word } })
        ).body.items,
      ).toEqual([]);
      expect(
        (await t.guest().get(`/api/itineraries/public/${created.body.id}`))
          .status,
      ).toBe(404);
      expect((await t.guest().get(`/api/authors/${leaver.id}`)).status).toBe(
        404,
      );
      const comments = (await detail(elsewhere.id)).body.comments as any[];
      expect(comments.map((c) => [c.text, c.author.name])).toEqual([
        ['I was here', 'Deleted user'],
      ]);
    });
  });

  describe('GEN-09 reports (row 93), GEN-10 moderation (row 94), GEN-07 audit log (row 91)', () => {
    const report = (
      account: Account,
      contentType: string,
      contentId: string,
      reason = 'Spam',
    ) =>
      account.client.post('/api/reports', { contentType, contentId, reason });

    it('a registered user reports a post, comment or itinerary with a reason, at most once per item', async () => {
      const mine = await post(author);
      const c = await comment(author, mine.id, 'Reported comment');
      const first = await report(reader, 'post', mine.id, 'Offensive');
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({
        contentType: 'post',
        contentId: mine.id,
        reason: 'Offensive',
        status: 'open',
        reporter: { id: reader.id },
      });
      expect((await report(reader, 'post', mine.id, 'Again')).status).toBe(409);
      expect((await report(reader, 'comment', c.id)).status).toBe(201);
      // Another user may report the same item.
      const second = await t.user();
      expect((await report(second, 'post', mine.id)).status).toBe(201);
      expect((await report(reader, 'post', mine.id, '')).status).toBe(400);
      expect((await report(reader, 'photo', mine.id)).status).toBe(400);
      expect(
        (await report(reader, 'post', '000000000000000000000000')).status,
      ).toBe(404);
      expect(
        (
          await t.guest().post('/api/reports', {
            contentType: 'post',
            contentId: mine.id,
            reason: 'x',
          })
        ).status,
      ).toBe(401);
      expect(
        (await report({ ...reader, client: await t.admin() }, 'post', mine.id))
          .status,
      ).toBe(403);
      // Private content of another user cannot be reported (it cannot even be seen).
      const draft = await post(author, { status: 'draft' });
      expect((await report(reader, 'post', draft.id)).status).toBe(404);
    });

    // GEN-10 (row of GEN-10) + Khaled decision 1 Dec 2026: the admin reaches a reported comment
    // through its post, so the report list returns the post id.
    it('the admin report list gives the post id of a reported comment', async () => {
      const admin = await t.admin();
      const mine = await post(author);
      const c = await comment(author, mine.id, 'Comment with a link');
      const created = (await report(reader, 'comment', c.id)).body;
      const all = [];
      for (let page = 1, pages = 1; page <= pages; page++) {
        const res = await admin.get('/api/admin/reports', {
          query: { contentType: 'comment', page },
        });
        pages = res.body.totalPages;
        all.push(...(res.body.items as any[]));
      }
      expect(all.find((r) => r.id === created.id)).toMatchObject({
        contentType: 'comment',
        contentId: c.id,
        postId: mine.id,
      });
    });

    it('the admin lists open reports and dismisses one: the content stays, the action is audited', async () => {
      const admin = await t.admin();
      const mine = await post(author);
      const created = (await report(reader, 'post', mine.id, 'Not nice')).body;
      const open = await admin.get('/api/admin/reports', {
        query: { contentType: 'post' },
      });
      expect(open.status).toBe(200);
      expect((open.body.items as any[]).every((r) => r.status === 'open')).toBe(
        true,
      );
      const all = [];
      for (let page = 1; page <= open.body.totalPages; page++) {
        all.push(
          ...((
            await admin.get('/api/admin/reports', {
              query: { contentType: 'post', page },
            })
          ).body.items as any[]),
        );
      }
      expect(all.find((r) => r.id === created.id)).toMatchObject({
        reason: 'Not nice',
        contentId: mine.id,
        reporter: { id: reader.id },
      });
      expect((await reader.client.get('/api/admin/reports')).status).toBe(403);

      const dismissed = await admin.patch(`/api/admin/reports/${created.id}`, {
        action: 'dismiss',
      });
      expect(dismissed.status).toBe(200);
      expect(dismissed.body.status).toBe('dismissed');
      expect((await detail(mine.id)).status).toBe(200);
      expect(
        (
          await admin.patch(`/api/admin/reports/${created.id}`, {
            action: 'hide',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await admin.patch(`/api/admin/reports/${created.id}`, {
            action: 'burn',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await reader.client.patch(`/api/admin/reports/${created.id}`, {
            action: 'dismiss',
          })
        ).status,
      ).toBe(403);
      const audit = await admin.get('/api/admin/audit-logs', {
        query: { action: 'dismiss_report' },
      });
      expect(
        (audit.body.items as any[]).some((e) => e.targetId === mine.id),
      ).toBe(true);
    });

    it('hiding through a report: hidden content is visible only to its author and admins', async () => {
      const admin = await t.admin();
      const word = unique('hideme');
      const mine = await post(author, { title: word });
      const created = (await report(reader, 'post', mine.id)).body;
      const hidden = await admin.patch(`/api/admin/reports/${created.id}`, {
        action: 'hide',
      });
      expect(hidden.body.status).toBe('content_hidden');
      expect((await detail(mine.id)).status).toBe(404);
      expect((await detail(mine.id, reader.client)).status).toBe(404);
      expect((await detail(mine.id, author.client)).status).toBe(200);
      expect((await detail(mine.id, admin)).status).toBe(200);
      expect(await listed({ keyword: word })).toEqual([]);
      expect(
        (await reader.client.post(`/api/posts/${mine.id}/like`)).status,
      ).toBe(404);
      // The author is told.
      expect(
        (await notifications(author.client)).some((n) =>
          /hidden/i.test(n.title),
        ),
      ).toBe(true);
      const audit = await admin.get('/api/admin/audit-logs', {
        query: { action: 'hide_content' },
      });
      expect(
        (audit.body.items as any[]).some(
          (e) =>
            e.targetId === mine.id && e.admin.email === process.env.ADMIN_EMAIL,
        ),
      ).toBe(true);
    });

    it('GEN-10, BLG-03, BLG-09: a comment deleted by an admin no longer counts on its post', async () => {
      const admin = await t.admin();
      const writer = await t.user('Count Keeper');
      const mine = await post(writer);
      const kept = await comment(reader, mine.id, 'Fine comment');
      const rude = await comment(reader, mine.id, 'Rude comment');
      const reported = await comment(reader, mine.id, 'Reported comment');
      expect(kept).toBeDefined();
      const count = async () =>
        (await writer.client.get('/api/posts/mine')).body.items.find(
          (p: any) => p.id === mine.id,
        ).commentCount as number;
      expect(await count()).toBe(3);
      // Deleted directly.
      expect(
        (await admin.delete(`/api/admin/content/comment/${rude.id}`)).status,
      ).toBe(204);
      expect(await count()).toBe(2);
      // Deleted through a report.
      const report = (await t.user()).client.post('/api/reports', {
        contentType: 'comment',
        contentId: reported.id,
        reason: 'Insult',
      });
      const created = (await report).body;
      expect(
        (
          await admin.patch(`/api/admin/reports/${created.id}`, {
            action: 'delete',
          })
        ).status,
      ).toBe(200);
      expect(await count()).toBe(1);
      const shown = await detail(mine.id);
      expect(shown.body.commentCount).toBe(1);
      expect((shown.body.comments as any[]).map((c) => c.text)).toEqual([
        'Fine comment',
      ]);
    });

    it('GEN-10, BLG-03, BLG-09: a hidden comment does not count on its post; unhiding counts it again, once', async () => {
      const admin = await t.admin();
      const writer = await t.user('Hidden Count');
      const mine = await post(writer);
      const first = await comment(reader, mine.id, 'First comment');
      const second = await comment(reader, mine.id, 'Second comment');
      const third = await comment(reader, mine.id, 'Third comment');
      const count = async () =>
        (await writer.client.get('/api/posts/mine')).body.items.find(
          (p: any) => p.id === mine.id,
        ).commentCount as number;
      const searched = async () =>
        (
          (
            await t
              .guest()
              .get('/api/posts', { query: { keyword: mine.title } })
          ).body.items as any[]
        ).find((p) => p.id === mine.id).commentCount as number;
      const hide = (id: string, action = 'hide') =>
        admin.patch(`/api/admin/content/comment/${id}/${action}`, {});
      expect(await count()).toBe(3);

      // Hidden directly, also by several requests at once: counted off once.
      const hides = await Promise.all([1, 2, 3].map(() => hide(first.id)));
      expect(hides.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await count()).toBe(2);
      expect(await searched()).toBe(2);
      // Hidden through a report.
      const created = (
        await (
          await t.user()
        ).client.post('/api/reports', {
          contentType: 'comment',
          contentId: second.id,
          reason: 'Spam',
        })
      ).body;
      expect(
        (
          await admin.patch(`/api/admin/reports/${created.id}`, {
            action: 'hide',
          })
        ).status,
      ).toBe(200);
      expect(await count()).toBe(1);
      expect((await detail(mine.id)).body.commentCount).toBe(1);

      // Unhiding counts it again, once.
      expect((await hide(first.id, 'unhide')).status).toBe(200);
      expect((await hide(first.id, 'unhide')).status).toBe(200);
      expect(await count()).toBe(2);

      // Deleting a comment that is already hidden does not count it off a second time.
      expect(
        (await reader.client.delete(`/api/comments/${second.id}`)).status,
      ).toBe(204);
      expect(await count()).toBe(2);
      expect((await hide(third.id)).status).toBe(200);
      expect(await count()).toBe(1);
      expect(
        (await admin.delete(`/api/admin/content/comment/${third.id}`)).status,
      ).toBe(204);
      expect(await count()).toBe(1);
      const shown = await detail(mine.id);
      expect(shown.body.commentCount).toBe(1);
      expect((shown.body.comments as any[]).map((c) => c.text)).toEqual([
        'First comment',
      ]);
    });

    it('GEN-10: a post deleted by an admin takes its comments, likes and images with it', async () => {
      const admin = await t.admin();
      const writer = await t.user('Deleted Writer');
      const mine = await post(writer);
      await comment(reader, mine.id, 'Will go too');
      await reader.client.post(`/api/posts/${mine.id}/like`);
      const image = (
        await writer.client.post(`/api/posts/${mine.id}/images`, undefined, {
          files: [
            {
              field: 'image',
              content: PNG,
              filename: 'a.png',
              contentType: 'image/png',
            },
          ],
        })
      ).body;
      expect((await t.guest().get(image.url as string)).status).toBe(200);
      expect(
        (await admin.delete(`/api/admin/content/post/${mine.id}`)).status,
      ).toBe(204);
      expect(
        await t.collection('comments').countDocuments({ post: t.oid(mine.id) }),
      ).toBe(0);
      expect(
        await t.collection('likes').countDocuments({ post: t.oid(mine.id) }),
      ).toBe(0);
      expect((await t.guest().get(image.url as string)).status).toBe(404);
    });

    it('GEN-10: an itinerary deleted by an admin takes its activity images with it', async () => {
      const admin = await t.admin();
      const writer = await t.user('Trip Writer');
      const trip = (
        await writer.client.post('/api/itineraries', {
          title: 'To be removed',
          countryCodes: ['EG'],
          startDate: '2030-01-01',
        })
      ).body;
      const tripDay = (
        await writer.client.post(`/api/itineraries/${trip.id}/days`, {
          cityId: 'cairo',
        })
      ).body;
      const activity = (
        await writer.client.post(
          `/api/itineraries/${trip.id}/days/${tripDay.id}/activities`,
          { name: 'Walk', description: 'Corniche' },
        )
      ).body;
      const image = (
        await writer.client.post(
          `/api/activities/${activity.id}/images`,
          undefined,
          {
            files: [
              {
                field: 'image',
                content: PNG,
                filename: 'a.png',
                contentType: 'image/png',
              },
            ],
          },
        )
      ).body;
      await writer.client.patch(`/api/itineraries/${trip.id}`, {
        visibility: 'public',
      });
      expect(
        (await admin.delete(`/api/admin/content/itinerary/${trip.id}`)).status,
      ).toBe(204);
      expect(
        (await writer.client.get(`/api/itineraries/${trip.id}`)).status,
      ).toBe(404);
      expect((await t.guest().get(image.url as string)).status).toBe(404);
    });

    it('the admin hides or deletes any post or comment directly; deletions are in the audit log', async () => {
      const admin = await t.admin();
      const mine = await post(author);
      const c = await comment(reader, mine.id, 'Rude words');
      // Hide a comment directly: only its author and admins still see it.
      const hide = await admin.patch(
        `/api/admin/content/comment/${c.id}/hide`,
        {},
      );
      expect(hide.status).toBe(200);
      expect((await detail(mine.id)).body.comments).toEqual([]);
      expect((await detail(mine.id, author.client)).body.comments).toEqual([]);
      expect(
        ((await detail(mine.id, reader.client)).body.comments as any[]).map(
          (x) => x.text,
        ),
      ).toEqual(['Rude words']);
      expect(
        ((await detail(mine.id, admin)).body.comments as any[]).map(
          (x) => x.text,
        ),
      ).toEqual(['Rude words']);
      expect(
        (
          await reader.client.patch(
            `/api/admin/content/comment/${c.id}/hide`,
            {},
          )
        ).status,
      ).toBe(403);
      expect(
        (await admin.patch(`/api/admin/content/photo/${c.id}/hide`, {})).status,
      ).toBe(400);

      // Delete the post directly.
      const gone = await admin.delete(`/api/admin/content/post/${mine.id}`);
      expect(gone.status).toBe(204);
      expect((await detail(mine.id, author.client)).status).toBe(404);
      expect(
        (await admin.delete(`/api/admin/content/post/${mine.id}`)).status,
      ).toBe(404);
      expect(
        (await reader.client.delete(`/api/admin/content/post/${mine.id}`))
          .status,
      ).toBe(403);
      const audit = await admin.get('/api/admin/audit-logs', {
        query: { action: 'delete_content' },
      });
      const entry = (audit.body.items as any[]).find(
        (e) => e.targetId === mine.id,
      );
      expect(entry).toMatchObject({
        action: 'delete_content',
        targetType: 'post',
      });
      expect(new Date(entry.createdAt as string).getTime()).toBeGreaterThan(
        Date.now() - 600_000,
      );
      expect((await reader.client.get('/api/admin/audit-logs')).status).toBe(
        403,
      );
      expect((await t.guest().get('/api/admin/audit-logs')).status).toBe(401);
    });

    // source: GEN-10 "Hidden content is visible only to its author and admins"; team leader
    // 29 Nov 2026: the post details say whether the post and each comment are hidden, so an admin
    // can see it (same as the hotel reviews).
    it('GEN-10: the post details mark a hidden post and hidden comments, seen only by their author and admins', async () => {
      const admin = await t.admin();
      const { id } = await post(author);
      const shown = await comment(reader, id, 'Shown');
      const hidden = await comment(reader, id, 'Hidden');
      const moderate = async (
        type: string,
        contentId: string,
        action: string,
      ) =>
        expect(
          (
            await admin.patch(
              `/api/admin/content/${type}/${contentId}/${action}`,
            )
          ).status,
        ).toBe(200);
      const flags = async (client?: Account['client']) => {
        const { status, body } = await detail(id, client);
        return status === 200
          ? {
              hidden: body.hidden,
              comments: (body.comments as any[]).map((c) => [c.id, c.hidden]),
            }
          : status;
      };
      const both = (post: boolean, second: boolean) => ({
        hidden: post,
        comments: [
          [shown.id, false],
          [hidden.id, second],
        ],
      });
      const onlyShown = (post: boolean) => ({
        hidden: post,
        comments: [[shown.id, false]],
      });

      // Nothing hidden: everyone sees everything.
      for (const client of [undefined, author.client, reader.client, admin]) {
        expect(await flags(client)).toEqual(both(false, false));
      }
      // Hidden comment: its author and admins; not the post's author or a guest.
      await moderate('comment', hidden.id, 'hide');
      expect(await flags(reader.client)).toEqual(both(false, true));
      expect(await flags(admin)).toEqual(both(false, true));
      expect(await flags(author.client)).toEqual(onlyShown(false));
      expect(await flags()).toEqual(onlyShown(false));
      // Hidden post: its author and admins.
      await moderate('post', id, 'hide');
      expect(await flags(admin)).toEqual(both(true, true));
      expect(await flags(author.client)).toEqual(onlyShown(true));
      expect(await flags(reader.client)).toBe(404);
      expect(await flags()).toBe(404);
      // Unhidden again.
      await moderate('post', id, 'unhide');
      await moderate('comment', hidden.id, 'unhide');
      expect(await flags()).toEqual(both(false, false));
    });

    // source: BLG-13 "The system shall allow an author to attach an itinerary to a post"; ITN-20
    // "Setting Private removes them immediately"; GEN-10 "Hidden content is visible only to its
    // author and admins"; ITN-01 delete; team leader 29 Nov 2026: itineraryId is always present,
    // null when the viewer may not see the itinerary or it is deleted.
    it('BLG-13: the post details return the attached itinerary id only to viewers who may see the itinerary', async () => {
      const admin = await t.admin();
      const { id } = await post(author);
      const seen = async () => ({
        author: (await detail(id, author.client)).body.itineraryId,
        reader: (await detail(id, reader.client)).body.itineraryId,
        guest: (await detail(id)).body.itineraryId,
        admin: (await detail(id, admin)).body.itineraryId,
      });
      const nobody = { author: null, reader: null, guest: null, admin: null };
      // Nothing attached yet.
      expect(await seen()).toEqual(nobody);

      const newTrip = async () => {
        const created = await author.client.post('/api/itineraries', {
          title: `Trip ${unique('t')}`,
          countryCodes: ['EG'],
          startDate: '2027-05-01',
        });
        expect(created.status).toBe(201);
        const itineraryId = created.body.id as string;
        const attached = await author.client.patch(
          `/api/posts/${id}/itinerary`,
          { itineraryId },
        );
        // The PATCH response keeps its shape.
        expect(attached.body).toEqual({ id, itineraryId });
        return itineraryId;
      };
      const setVisibility = async (tripId: string, visibility: string) =>
        expect(
          (
            await author.client.patch(`/api/itineraries/${tripId}`, {
              visibility,
            })
          ).status,
        ).toBe(200);
      const moderate = async (tripId: string, action: string) =>
        expect(
          (
            await admin.patch(
              `/api/admin/content/itinerary/${tripId}/${action}`,
            )
          ).status,
        ).toBe(200);

      // Private (ITN-01 default): its owner only, no admin exception.
      const trip = await newTrip();
      expect(await seen()).toEqual({ ...nobody, author: trip });
      // Public: everyone.
      await setVisibility(trip, 'public');
      expect(await seen()).toEqual({
        author: trip,
        reader: trip,
        guest: trip,
        admin: trip,
      });
      // Hidden and public: owner and admins.
      await moderate(trip, 'hide');
      expect(await seen()).toEqual({ ...nobody, author: trip, admin: trip });
      // Hidden and private: owner only.
      await setVisibility(trip, 'private');
      expect(await seen()).toEqual({ ...nobody, author: trip });
      await setVisibility(trip, 'public');
      await moderate(trip, 'unhide');
      expect((await seen()).guest).toBe(trip);
      // Deleted by its owner, then one deleted by an admin: null for everyone.
      expect(
        (await author.client.delete(`/api/itineraries/${trip}`)).status,
      ).toBe(204);
      expect(await seen()).toEqual(nobody);
      const second = await newTrip();
      expect(
        (await admin.delete(`/api/admin/content/itinerary/${second}`)).status,
      ).toBe(204);
      expect(await seen()).toEqual(nobody);
    });

    it('a hidden itinerary leaves the public search and stays visible to its owner', async () => {
      const admin = await t.admin();
      const title = `Hidden trip ${unique('h')}`;
      const created = await author.client.post('/api/itineraries', {
        title,
        countryCodes: ['EG'],
        startDate: '2030-01-01',
      });
      await author.client.patch(`/api/itineraries/${created.body.id}`, {
        visibility: 'public',
      });
      expect(
        (await report(reader, 'itinerary', created.body.id as string)).status,
      ).toBe(201);
      expect(
        (
          await admin.patch(
            `/api/admin/content/itinerary/${created.body.id}/hide`,
            { reason: 'Reported' },
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await t.guest().get('/api/itineraries/public/search', {
            query: { keyword: title },
          })
        ).body.items,
      ).toEqual([]);
      expect(
        (await t.guest().get(`/api/itineraries/public/${created.body.id}`))
          .status,
      ).toBe(404);
      expect(
        (await reader.client.post(`/api/itineraries/${created.body.id}/clone`))
          .status,
      ).toBe(404);
      const ownerView = await author.client.get(
        `/api/itineraries/${created.body.id}`,
      );
      expect(ownerView.status).toBe(200);
      expect(ownerView.body.hidden).toBe(true);
      // GEN-10: "Hidden content is visible only to its author and admins": the read-only public
      // view still opens for the author and for an admin, for nobody else.
      const publicView = `/api/itineraries/public/${created.body.id}`;
      expect((await admin.get(publicView)).status).toBe(200);
      expect((await author.client.get(publicView)).status).toBe(200);
      expect((await reader.client.get(publicView)).status).toBe(404);
      expect(
        (
          await admin.patch(
            `/api/admin/content/itinerary/${created.body.id}/unhide`,
          )
        ).status,
      ).toBe(200);
      expect(
        (await t.guest().get(`/api/itineraries/public/${created.body.id}`))
          .status,
      ).toBe(200);
    });
  });

  describe('ACC-13 moderators (row 12), ACC-14 accounts (row 13), ACC-15/16 suspension and providers (rows 14-15)', () => {
    it('ACC-13: creates a moderator linked to exactly one airline or hotel with a temporary password to change at first login', async () => {
      const admin = await t.admin();
      const airline = await t.airline();
      const email = `${unique('mod')}@example.com`;
      const body = {
        name: 'Mona Moderator',
        email,
        role: 'airline_moderator',
        providerId: airline.id,
        temporaryPassword: 'Temp0rary!x',
      };
      const res = await admin.post('/api/admin/moderators', body);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Mona Moderator',
        email,
        role: 'airline_moderator',
        airlineId: airline.id,
        mustChangePassword: true,
      });
      expect(res.body.hotelId).toBeUndefined();
      expect((await admin.post('/api/admin/moderators', body)).status).toBe(
        409,
      );
      for (const broken of [
        { role: 'admin' },
        { role: 'user' },
        { providerId: 'x' },
        { temporaryPassword: 'weak' },
        { email: 'nope' },
        { name: '' },
      ]) {
        const bad = await admin.post('/api/admin/moderators', {
          ...body,
          email: `${unique('m')}@example.com`,
          ...broken,
        });
        expect(bad.status).toBe(400);
      }
      // The provider must exist and match the role.
      const hotel = await t.hotel();
      expect(
        (
          await admin.post('/api/admin/moderators', {
            ...body,
            email: `${unique('m')}@example.com`,
            providerId: hotel.id,
          })
        ).status,
      ).toBe(404);
      expect(
        (await reader.client.post('/api/admin/moderators', body)).status,
      ).toBe(403);

      const client = t.guest();
      const login = await client.post('/api/auth/login', {
        email,
        password: 'Temp0rary!x',
      });
      expect(login.status).toBe(200);
      expect(login.body).toMatchObject({
        role: 'airline_moderator',
        airlineId: airline.id,
        mustChangePassword: true,
      });
      // Must change the password before managing the airline.
      expect(
        (
          await client.put(`/api/airlines/${airline.id}/baggage-policy`, {
            extraBagPrice: 100,
            maxExtraBagsPerPassenger: 1,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await client.patch('/api/auth/change-password', {
            currentPassword: 'Temp0rary!x',
            newPassword: PASSWORD,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await client.put(`/api/airlines/${airline.id}/baggage-policy`, {
            extraBagPrice: 100,
            maxExtraBagsPerPassenger: 1,
          })
        ).status,
      ).toBe(200);
      const audit = await admin.get('/api/admin/audit-logs', {
        query: { action: 'create_moderator' },
      });
      expect(
        (audit.body.items as any[]).some((e) => e.targetId === res.body.id),
      ).toBe(true);
    });

    // source: ACC-01 (Mandatory row 2) "already registered" email rejected with an inline error;
    // ACC-13 (row 12) create moderator; GEN-02 field-level errors. The same 409 body on both
    // routes = not in source (Q0, F-auth-2).
    it('ACC-13: a moderator email that is already registered gets the same 409 as sign-up (Q0)', async () => {
      const admin = await t.admin();
      const taken = await t.user('Taken Email');
      const airline = await t.airline();
      const asModerator = await admin.post('/api/admin/moderators', {
        name: 'Mona Moderator',
        email: taken.email,
        role: 'airline_moderator',
        providerId: airline.id,
        temporaryPassword: 'Temp0rary!x',
      });
      const asSignUp = await t.guest().post('/api/auth/register', {
        name: 'Again',
        email: taken.email,
        password: PASSWORD,
        acceptTerms: true,
      });
      expect([asModerator.status, asSignUp.status]).toEqual([409, 409]);
      expect({
        message: asModerator.body.message,
        fieldErrors: asModerator.body.fieldErrors,
      }).toEqual({
        message: 'An account with this email already exists',
        fieldErrors: [
          {
            field: 'email',
            messages: ['An account with this email already exists'],
          },
        ],
      });
      expect(asModerator.body.fieldErrors).toEqual(asSignUp.body.fieldErrors);
    });

    // source: GEN-07 (Mandatory row 91) audit log of admin actions; the targetType of an account
    // is 'account' for every account action = not in source (Q0, F-admin-3).
    it('GEN-07: creating a moderator is logged with targetType account, like the other account actions (Q0)', async () => {
      const admin = await t.admin();
      const airline = await t.airline();
      const res = await admin.post('/api/admin/moderators', {
        name: 'Audit Moderator',
        email: `${unique('mod')}@example.com`,
        role: 'airline_moderator',
        providerId: airline.id,
        temporaryPassword: 'Temp0rary!x',
      });
      expect(res.status).toBe(201);
      const audit = await admin.get('/api/admin/audit-logs', {
        query: { action: 'create_moderator' },
      });
      const entry = (audit.body.items as any[]).find(
        (e) => e.targetId === res.body.id,
      );
      expect(entry.targetType).toBe('account');
    });

    it('ACC-14: paginated list of all accounts with name, email, role, status, registration date; search and filters', async () => {
      const admin = await t.admin();
      const word = unique('findme');
      const target = await t.user(`Zed ${word}`);
      const byName = await admin.get('/api/admin/accounts', {
        query: { search: word.toUpperCase() },
      });
      expect(byName.status).toBe(200);
      expect(byName.body).toMatchObject({ page: 1, pageSize: 10, total: 1 });
      expect(byName.body.items[0]).toMatchObject({
        id: target.id,
        name: `Zed ${word}`,
        email: target.email,
        role: 'user',
        status: 'active',
      });
      expect(
        new Date(byName.body.items[0].registrationDate as string).getTime(),
      ).toBeGreaterThan(Date.now() - 600_000);
      expect(JSON.stringify(byName.body)).not.toMatch(
        /passwordHash|\$2[aby]\$/,
      );
      const byEmail = await admin.get('/api/admin/accounts', {
        query: { search: target.email.slice(0, 12) },
      });
      expect((byEmail.body.items as any[]).map((a) => a.id)).toContain(
        target.id,
      );
      const admins = await admin.get('/api/admin/accounts', {
        query: { role: 'admin' },
      });
      expect(
        (admins.body.items as any[]).every((a) => a.role === 'admin'),
      ).toBe(true);
      expect(admins.body.total).toBeGreaterThanOrEqual(1);
      expect(
        (
          await admin.get('/api/admin/accounts', {
            query: { search: word, role: 'hotel_moderator' },
          })
        ).body.total,
      ).toBe(0);
      expect(
        (
          await admin.get('/api/admin/accounts', {
            query: { search: word, status: 'suspended' },
          })
        ).body.total,
      ).toBe(0);
      expect(
        (await admin.get('/api/admin/accounts', { query: { role: 'king' } }))
          .status,
      ).toBe(400);
      // Self-contained: guarantee more than one full page of accounts exist.
      for (let i = 0; i < 10; i++) await t.user(`Page filler ${i} ${word}`);
      const everyone = await admin.get('/api/admin/accounts');
      expect(everyone.body.items).toHaveLength(10);
      expect(everyone.body.total).toBeGreaterThan(10);
      expect((await reader.client.get('/api/admin/accounts')).status).toBe(403);
      expect((await t.guest().get('/api/admin/accounts')).status).toBe(401);
    });

    it('ACC-16: a suspended user cannot log in and sees "account suspended"; reactivation restores access; both are audited and notified', async () => {
      const admin = await t.admin();
      const target = await t.user('Suspended Sam');
      const own = await post(target, { title: `Stays visible ${unique('v')}` });
      const suspended = await admin.patch(
        `/api/admin/accounts/${target.id}/suspend`,
        { reason: 'Abusive content' },
      );
      expect(suspended.status).toBe(200);
      expect(suspended.body.status).toBe('suspended');
      // The running session ends and login is refused with the message.
      expect([401, 403]).toContain(
        (await target.client.get('/api/auth/me')).status,
      );
      const login = await t
        .guest()
        .post('/api/auth/login', { email: target.email, password: PASSWORD });
      expect(login.status).toBe(403);
      expect(login.body.message).toMatch(/account suspended/i);
      // A wrong password still gets the generic message.
      expect(
        (
          await t.guest().post('/api/auth/login', {
            email: target.email,
            password: 'Wrong1234',
          })
        ).status,
      ).toBe(401);
      // Their content stays visible.
      expect((await detail(own.id)).status).toBe(200);
      expect(
        (await admin.patch(`/api/admin/accounts/${target.id}/suspend`, {}))
          .status,
      ).toBe(409);
      expect(
        (
          await reader.client.patch(
            `/api/admin/accounts/${target.id}/reactivate`,
            {},
          )
        ).status,
      ).toBe(403);

      const back = await admin.patch(
        `/api/admin/accounts/${target.id}/reactivate`,
        {},
      );
      expect(back.status).toBe(200);
      expect(back.body.status).toBe('active');
      const client = t.guest();
      expect(
        (
          await client.post('/api/auth/login', {
            email: target.email,
            password: PASSWORD,
          })
        ).status,
      ).toBe(200);
      // GEN-01: notification of the suspension.
      expect(
        (await notifications(client)).some(
          (n) =>
            /suspend/i.test(n.title) && n.message.includes('Abusive content'),
        ),
      ).toBe(true);
      // GEN-07: both actions are in the audit log.
      for (const action of ['suspend_account', 'reactivate_account']) {
        const audit = await admin.get('/api/admin/audit-logs', {
          query: { action },
        });
        expect(
          (audit.body.items as any[]).some((e) => e.targetId === target.id),
        ).toBe(true);
      }
      // An admin account cannot be suspended.
      const adminId = (await admin.get('/api/auth/me')).body.id as string;
      expect(
        (await admin.patch(`/api/admin/accounts/${adminId}/suspend`, {}))
          .status,
      ).toBe(403);
      expect(
        (
          await admin.patch(
            '/api/admin/accounts/000000000000000000000000/suspend',
            {},
          )
        ).status,
      ).toBe(404);
    });

    it('ACC-15: a suspended moderator cannot log in; deactivating a provider is separate and notifies its moderator', async () => {
      const admin = await t.admin();
      const airline = await airlineWithModerator(t);
      const hotel = await hotelWithModerator(t);
      // Suspend the moderator: the airline itself stays active.
      expect(
        (
          await admin.patch(
            `/api/admin/accounts/${airline.moderator.id}/suspend`,
            {},
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await t.guest().post('/api/auth/login', {
            email: airline.moderator.email,
            password: PASSWORD,
          })
        ).status,
      ).toBe(403);
      expect(
        (await t.guest().get(`/api/airlines/${airline.airlineId}`)).status,
      ).toBe(200);
      expect(
        (
          await admin.patch(
            `/api/admin/accounts/${airline.moderator.id}/reactivate`,
            {},
          )
        ).status,
      ).toBe(200);

      // Deactivate the hotel: its moderator can still log in.
      const off = await admin.patch(
        `/api/admin/providers/hotel/${hotel.hotelId}/deactivate`,
        { reason: 'Licence expired' },
      );
      expect(off.status).toBe(200);
      expect(off.body).toMatchObject({ id: hotel.hotelId, active: false });
      expect((await t.guest().get(`/api/hotels/${hotel.hotelId}`)).status).toBe(
        404,
      );
      expect(
        (
          await t.guest().post('/api/auth/login', {
            email: hotel.moderator.email,
            password: PASSWORD,
          })
        ).status,
      ).toBe(200);
      expect(
        (await notifications(hotel.moderator.client)).some(
          (n) =>
            /deactivated/i.test(n.title) &&
            n.message.includes('Licence expired'),
        ),
      ).toBe(true);
      expect(
        (
          await admin.patch(
            `/api/admin/providers/hotel/${hotel.hotelId}/deactivate`,
            {},
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await admin.patch(
            `/api/admin/providers/resort/${hotel.hotelId}/deactivate`,
            {},
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await admin.patch(
            '/api/admin/providers/hotel/000000000000000000000000/deactivate',
            {},
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await reader.client.patch(
            `/api/admin/providers/hotel/${hotel.hotelId}/reactivate`,
            {},
          )
        ).status,
      ).toBe(403);
      const on = await admin.patch(
        `/api/admin/providers/hotel/${hotel.hotelId}/reactivate`,
        {},
      );
      expect(on.body).toMatchObject({ id: hotel.hotelId, active: true });
      expect((await t.guest().get(`/api/hotels/${hotel.hotelId}`)).status).toBe(
        200,
      );
      expect(
        (
          await admin.patch(
            `/api/admin/providers/hotel/${hotel.hotelId}/reactivate`,
            {},
          )
        ).status,
      ).toBe(409);
      const audit = await admin.get('/api/admin/audit-logs', {
        query: { action: 'deactivate_hotel' },
      });
      expect(
        (audit.body.items as any[]).some((e) => e.targetId === hotel.hotelId),
      ).toBe(true);
    });

    // source: Mandatory row 14 (ACC-15) "Affected parties receive an in-app notification.";
    // PDF 8.2 "Affected parties must receive an in-app notification."; Mandatory row 85 (GEN-01)
    // "provider suspension". Several moderators may be linked to one provider (ACC-13, Q0), so
    // every one of them is an affected party. Titles "deactivated"/"reactivated": not in source (Q0).
    it('ACC-15: deactivating and reactivating a hotel notifies every moderator linked to it', async () => {
      const admin = await t.admin();
      const hotel = await hotelWithModerator(t);
      const second = await t.moderator('hotel_moderator', hotel.hotelId);
      const off = await admin.patch(
        `/api/admin/providers/hotel/${hotel.hotelId}/deactivate`,
        { reason: 'Fire safety check' },
      );
      expect(off.status).toBe(200);
      for (const moderator of [hotel.moderator, second]) {
        const messages = (await notifications(moderator.client)).filter((n) =>
          /deactivated/i.test(n.title),
        );
        expect(messages).toHaveLength(1);
        expect(messages[0].message).toContain('Fire safety check');
      }
      const on = await admin.patch(
        `/api/admin/providers/hotel/${hotel.hotelId}/reactivate`,
        {},
      );
      expect(on.status).toBe(200);
      for (const moderator of [hotel.moderator, second]) {
        expect(
          (await notifications(moderator.client)).filter((n) =>
            /reactivated/i.test(n.title),
          ),
        ).toHaveLength(1);
      }
    });

    // source: as above (Mandatory rows 14 and 85, PDF 8.2), for an airline.
    it('ACC-15: deactivating and reactivating an airline notifies every moderator linked to it', async () => {
      const admin = await t.admin();
      const airline = await airlineWithModerator(t);
      const second = await t.moderator('airline_moderator', airline.airlineId);
      const off = await admin.patch(
        `/api/admin/providers/airline/${airline.airlineId}/deactivate`,
        { reason: 'Operating licence review' },
      );
      expect(off.status).toBe(200);
      for (const moderator of [airline.moderator, second]) {
        const messages = (await notifications(moderator.client)).filter((n) =>
          /deactivated/i.test(n.title),
        );
        expect(messages).toHaveLength(1);
        expect(messages[0].message).toContain('Operating licence review');
      }
      const on = await admin.patch(
        `/api/admin/providers/airline/${airline.airlineId}/reactivate`,
        {},
      );
      expect(on.status).toBe(200);
      for (const moderator of [airline.moderator, second]) {
        expect(
          (await notifications(moderator.client)).filter((n) =>
            /reactivated/i.test(n.title),
          ),
        ).toHaveLength(1);
      }
    });
  });

  describe('GEN-01 in-app notifications (row 85)', () => {
    it('unread count, list and mark as read; only the own notifications', async () => {
      const admin = await t.admin();
      const target = await t.user('Notified Nada');
      // Two notifications: suspension and reactivation.
      await admin.patch(`/api/admin/accounts/${target.id}/suspend`, {});
      await admin.patch(`/api/admin/accounts/${target.id}/reactivate`, {});
      const client = t.guest();
      await client.post('/api/auth/login', {
        email: target.email,
        password: PASSWORD,
      });
      expect(
        (await client.get('/api/notifications/unread-count')).body.count,
      ).toBe(2);
      const list = await client.get('/api/notifications');
      expect(list.status).toBe(200);
      expect(list.body.total).toBe(2);
      // Newest first.
      expect((list.body.items as any[]).map((n) => n.title)).toEqual([
        'Account Reactivated',
        'Account Suspended',
      ]);
      expect((list.body.items as any[]).every((n) => n.read === false)).toBe(
        true,
      );
      const first = list.body.items[0].id as string;
      // Another user cannot read or mark it.
      expect(
        (await reader.client.patch(`/api/notifications/${first}/read`)).status,
      ).toBe(404);
      const marked = await client.patch(`/api/notifications/${first}/read`);
      expect(marked.status).toBe(200);
      expect(marked.body.read).toBe(true);
      expect(
        (await client.get('/api/notifications/unread-count')).body.count,
      ).toBe(1);
      const unread = await client.get('/api/notifications', {
        query: { unreadOnly: true },
      });
      expect((unread.body.items as any[]).map((n) => n.title)).toEqual([
        'Account Suspended',
      ]);
      expect((await client.patch('/api/notifications/read-all')).status).toBe(
        200,
      );
      expect(
        (await client.get('/api/notifications/unread-count')).body.count,
      ).toBe(0);
      expect((await t.guest().get('/api/notifications')).status).toBe(401);
      expect(
        (await t.guest().get('/api/notifications/unread-count')).status,
      ).toBe(401);
    });
  });

  describe('GEN-12 reference data (row 99), GEN-02 / GEN-13 errors (rows 86, 100)', () => {
    it('countries, cities and supported currencies are seeded from the official datasets', async () => {
      const countries = await t.guest().get('/api/countries');
      expect(countries.body.total).toBe(8);
      expect(countries.body.items).toContainEqual({
        code: 'AE',
        name: 'United Arab Emirates',
        currency: 'AED',
      });
      const cities = await t.guest().get('/api/cities');
      expect(cities.body.total).toBe(8);
      expect(cities.body.items).toContainEqual({
        cityId: 'new_york',
        name: 'New York',
        countryCode: 'US',
      });
      expect(
        (await t.guest().get('/api/cities', { query: { country: 'DE' } })).body
          .items,
      ).toEqual([
        { cityId: 'frankfurt', name: 'Frankfurt', countryCode: 'DE' },
      ]);
      const currencies = await t.guest().get('/api/currencies');
      expect(
        (currencies.body.items as any[]).map((c) => c.code).sort(),
      ).toEqual(['AED', 'EGP', 'EUR', 'GBP', 'JPY', 'SAR', 'USD']);
      const attractions = await t
        .guest()
        .get('/api/attractions', { query: { city: 'cairo' } });
      expect(attractions.body.items).toEqual([
        {
          attractionId: 'att-1',
          name: 'Giza Pyramids and Sphinx',
          cityId: 'cairo',
        },
      ]);
      expect((await t.guest().get('/api/attractions')).body.total).toBe(8);
    });

    // source: section 5.1 line 131 "the supported currencies are the currency codes listed in
    // the Countries.csv" (Mock Data UPDATED.xlsx: EGP AED GBP USD EUR JPY SAR). CHF is not one
    // of them. Exit code and message wording: not in source (Q0).
    it('the seed stops when PLATFORM_CURRENCY is not a Countries.csv currency, and adds no currency', () => {
      const backend = join(__dirname, '..', '..');
      const run = spawnSync(
        process.execPath,
        [
          join(backend, 'node_modules', 'ts-node', 'dist', 'bin.js'),
          '-r',
          'tsconfig-paths/register',
          join(backend, 'src', 'database', 'seed.ts'),
        ],
        {
          cwd: backend,
          env: { ...process.env, PLATFORM_CURRENCY: 'CHF' },
          encoding: 'utf8',
        },
      );
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(
        'PLATFORM_CURRENCY CHF is not a supported currency. Use one of the currency codes in Countries.csv: AED, EGP, EUR, GBP, JPY, SAR, USD (GEN-12).',
      );
    });

    it('after the refused seed, the supported currencies are still the 7 Countries.csv codes', async () => {
      const currencies = await t.guest().get('/api/currencies');
      expect(
        (currencies.body.items as any[]).map((c) => c.code).sort(),
      ).toEqual(['AED', 'EGP', 'EUR', 'GBP', 'JPY', 'SAR', 'USD']);
    });

    it('every error has the same shape, with field-level messages for validation errors', async () => {
      const res = await t
        .guest()
        .post('/api/auth/register', { email: 'bad', password: 'x' });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        statusCode: 400,
        error: 'BAD_REQUEST',
        path: '/api/auth/register',
      });
      expect(typeof res.body.message).toBe('string');
      expect(new Date(res.body.timestamp as string).getTime()).toBeGreaterThan(
        Date.now() - 60_000,
      );
      for (const fieldError of res.body.fieldErrors as any[]) {
        expect(typeof fieldError.field).toBe('string');
        expect(fieldError.messages.length).toBeGreaterThan(0);
      }
      expect(
        (res.body.fieldErrors as any[]).map((e) => e.field).sort(),
      ).toEqual(['acceptTerms', 'email', 'name', 'password']);
      const missing = await t.guest().get('/api/flights/not-an-id');
      expect(missing.status).toBe(400);
      expect(missing.body).toMatchObject({
        statusCode: 400,
        error: 'BAD_REQUEST',
      });
      const unknown = await t.guest().get('/api/no-such-route');
      expect(unknown.body).toMatchObject({
        statusCode: 404,
        error: 'NOT_FOUND',
        path: '/api/no-such-route',
      });
    });

    // source: section 6.7 line 241 "server-side validation and consistent error responses"
    // (R-6.7-1, GEN-13, GEN-02). The status and message for a malformed id: not in source (Q0),
    // the same 400 that GET /api/flights/not-an-id gives above (ParseObjectIdPipe on every id).
    it.each([
      ['user', 'get', '/api/flight-bookings/not-an-id', undefined],
      [
        'user',
        'patch',
        '/api/flight-bookings/not-an-id/change-flight',
        { segment: 'outbound', newFlightId: '665f1c2a9b1e8a00123400ff' },
      ],
      [
        'user',
        'patch',
        '/api/flight-bookings/not-an-id/seat',
        { passengerIndex: 0, seatNumber: '1A' },
      ],
      ['user', 'get', '/api/flight-bookings/not-an-id/seats', undefined],
      ['user', 'get', '/api/flight-bookings/not-an-id/e-ticket', undefined],
      ['user', 'post', '/api/flight-bookings/not-an-id/cancel', undefined],
      ['user', 'get', '/api/hotel-bookings/not-an-id', undefined],
      ['user', 'post', '/api/hotel-bookings/not-an-id/cancel', undefined],
      ['user', 'get', '/api/bookings/flight/not-an-id/policies', undefined],
      [
        'user',
        'post',
        '/api/bookings/hotel/not-an-id/accept-policies',
        { accepted: true },
      ],
      ['user', 'post', '/api/payments/not-an-id/retry', {}],
      ['user', 'get', '/api/payments/not-an-id', undefined],
      ['user', 'get', '/api/refunds/not-an-id', undefined],
      ['user', 'patch', '/api/itineraries/not-an-id', { title: 'Renamed' }],
      ['user', 'delete', '/api/itineraries/not-an-id', undefined],
      ['admin', 'patch', '/api/admin/accounts/not-an-id/suspend', {}],
      ['admin', 'patch', '/api/admin/accounts/not-an-id/reactivate', {}],
      [
        'admin',
        'patch',
        '/api/admin/providers/airline/not-an-id/deactivate',
        {},
      ],
      ['admin', 'patch', '/api/admin/providers/hotel/not-an-id/reactivate', {}],
    ] as const)(
      'a malformed id answers 400 like every other id route: %s %s %s',
      async (role, method, path, body) => {
        const client = role === 'admin' ? await t.admin() : reader.client;
        const res =
          method === 'get' || method === 'delete'
            ? await client[method](path)
            : await client[method](path, body);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
          statusCode: 400,
          error: 'BAD_REQUEST',
          message:
            "Invalid ObjectId: 'not-an-id' is not a valid MongoDB ObjectId",
          path,
        });
      },
    );

    // source: section 7.1 R-7.1-11 "document and demonstrate APIs through Swagger UI" and section
    // 6.7 (R-6.7-1) consistent error responses. Status and message: not in source (Q0), the same
    // 400 as above. These routes answered 400 but Swagger did not list it (G13 note, F-flights-4,
    // F-hotel-bookings-6, F-itineraries-8, F-blog-data-2, F-admin-5); the contract check
    // (zz-openapi-contract) fails while a status is undocumented.
    const someId = '665f1c2a9b1e8a00123400a1';
    it.each([
      ['guest', 'get', '/api/airlines/not-an-id'],
      ['user', 'post', '/api/flights/not-an-id/cancel'],
      ['user', 'get', '/api/flights/not-an-id/passengers/export'],
      ['hotel', 'delete', `/api/hotels/not-an-id/rooms/${someId}`],
      ['user', 'delete', '/api/reviews/not-an-id'],
      ['guest', 'get', '/api/hotels/not-an-id/reviews'],
      ['user', 'delete', '/api/activities/not-an-id'],
      ['user', 'delete', `/api/activities/not-an-id/images/${someId}`],
      ['user', 'delete', '/api/budgets/not-an-id'],
      ['user', 'delete', '/api/transport-costs/not-an-id'],
      ['user', 'post', '/api/itineraries/not-an-id/clone'],
      ['user', 'get', '/api/itineraries/not-an-id/pdf'],
      ['user', 'delete', `/api/posts/not-an-id/images/${someId}`],
      ['user', 'delete', '/api/favourites/not-an-id'],
      ['admin', 'delete', '/api/admin/content/post/not-an-id'],
    ] as const)(
      'a malformed id answers the documented 400: %s %s %s',
      async (role, method, path) => {
        const client =
          role === 'admin'
            ? await t.admin()
            : role === 'hotel'
              ? (await hotelWithModerator(t)).moderator.client
              : role === 'guest'
                ? t.guest()
                : reader.client;
        const res =
          method === 'get' || method === 'delete'
            ? await client[method](path)
            : await client[method](path, {});
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
          statusCode: 400,
          error: 'BAD_REQUEST',
          message:
            "Invalid ObjectId: 'not-an-id' is not a valid MongoDB ObjectId",
          path,
        });
      },
    );

    // source: GEN-10 (Mandatory row 94) the admin deletes a post, comment, review or itinerary;
    // any other type answers 400 (status and message: not in source, Q0; F-admin-5).
    it('deleting content of a type that cannot be moderated answers the documented 400', async () => {
      const path = `/api/admin/content/flight/${someId}`;
      const res = await (await t.admin()).delete(path);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        statusCode: 400,
        error: 'BAD_REQUEST',
        message: 'Validation failed (enum string is expected)',
        path,
      });
    });

    // source: ACC-11 (Mandatory row 10) role-based access; section 6.1 a registered user's own
    // bookings and itineraries. A logged-in account with another role gets 403; the message is
    // RolesGuard's NO_PERMISSION (Q0). Swagger did not list the 403 on these routes
    // (F-flight-bookings-4, F-hotel-bookings-6, F-itineraries-8).
    it.each([
      ['get', '/api/flight-bookings'],
      ['get', `/api/flight-bookings/${someId}`],
      ['patch', `/api/flight-bookings/${someId}/change-flight`],
      ['patch', `/api/flight-bookings/${someId}/seat`],
      ['get', '/api/hotel-bookings'],
      ['get', `/api/hotel-bookings/${someId}`],
      ['get', `/api/itineraries/${someId}/hotels`],
      ['get', `/api/itineraries/${someId}/pdf`],
      ['post', `/api/itineraries/${someId}/bookings`],
      ['get', `/api/itineraries/${someId}/flights`],
      ['patch', `/api/itineraries/${someId}`],
      ['delete', `/api/itineraries/${someId}`],
      ['post', `/api/itineraries/${someId}/days`],
      ['patch', `/api/itineraries/${someId}/days/reorder`],
      ['patch', `/api/itineraries/${someId}/days/${someId}`],
      ['delete', `/api/itineraries/${someId}/days/${someId}`],
      ['post', `/api/itineraries/${someId}/days/${someId}/activities`],
      ['patch', `/api/activities/${someId}`],
      ['delete', `/api/activities/${someId}`],
      ['post', `/api/activities/${someId}/images`],
      ['delete', `/api/activities/${someId}/images/${someId}`],
      ['post', `/api/itineraries/${someId}/days/${someId}/budgets`],
      ['patch', `/api/budgets/${someId}`],
      ['delete', `/api/budgets/${someId}`],
      ['get', `/api/itineraries/${someId}/budget-summary`],
      ['post', `/api/itineraries/${someId}/transport-costs`],
      ['patch', `/api/transport-costs/${someId}`],
      ['delete', `/api/transport-costs/${someId}`],
    ] as const)(
      'an admin gets the documented 403 on a registered-user route: %s %s',
      async (method, path) => {
        const admin = await t.admin();
        const res =
          method === 'get' || method === 'delete'
            ? await admin[method](path)
            : await admin[method](path, {});
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({
          statusCode: 403,
          error: 'FORBIDDEN',
          message: 'You do not have permission to do this',
          path,
        });
      },
    );
  });

  // New endpoint (MILESTONE2_FRONTEND_SPEC section 8, decided by the team leader 23 Nov): the admin's
  // providers table (P-50) and the provider select of Create Moderator (P-49). ACC-13 a moderator
  // is linked to one provider (a provider may have several moderators: all are listed), ACC-15
  // active flag, GEN-05 10 per page, admin only (ACC-11), name A to Z.
  describe('GET /api/admin/providers (P-50, ACC-13, ACC-15)', () => {
    const providers = async (query: Record<string, string | number>) =>
      (await t.admin()).get('/api/admin/providers', { query });

    it('lists airlines by name with code, logo, active, moderators and createdAt', async () => {
      const prefix = unique('Prov');
      const beta = await t.airline(`${prefix} Beta`);
      const alpha = await t.airline(`${prefix} Alpha`);
      const moderator = await t.moderator('airline_moderator', beta.id);
      const res = await providers({ type: 'airline', search: prefix });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 2,
        totalPages: 1,
      });
      expect((res.body.items as any[]).map((p) => p.id)).toEqual([
        alpha.id,
        beta.id,
      ]);
      expect(res.body.items[0]).toMatchObject({
        id: alpha.id,
        type: 'airline',
        name: `${prefix} Alpha ${alpha.code}`,
        code: alpha.code,
        logoUrl: null,
        active: true,
        moderators: [],
      });
      expect(typeof res.body.items[0].createdAt).toBe('string');
      expect(res.body.items[1].moderators).toEqual([
        { id: moderator.id, name: 'Test Moderator', email: moderator.email },
      ]);
    });

    it('lists hotels with city, country and photo', async () => {
      const name = unique('ProvHotel');
      const hotel = await t.hotel({ name });
      const res = await providers({ type: 'hotel', search: name });
      expect(res.body.items).toEqual([
        expect.objectContaining({
          id: hotel.id,
          type: 'hotel',
          name,
          cityId: 'cairo',
          countryCode: 'EG',
          photoUrl: null,
          active: true,
          moderators: [],
        }),
      ]);
    });

    it('searches airlines by code too, ignoring case', async () => {
      // The name must not contain the code, so only the code can match.
      const admin = await t.admin();
      const name = `Provider ${Date.now()}`;
      let created: { status: number; body: any } = { status: 0, body: {} };
      let code = '';
      for (let attempt = 0; attempt < 20 && created.status !== 201; attempt++) {
        code = Array.from({ length: 3 }, () =>
          String.fromCharCode(65 + Math.floor(Math.random() * 26)),
        ).join('');
        if (name.toUpperCase().includes(code)) continue;
        created = await admin.post('/api/airlines', undefined, {
          fields: { name, code },
        });
      }
      expect(created.status).toBe(201);
      const res = await providers({
        type: 'airline',
        search: code.toLowerCase(),
      });
      expect((res.body.items as any[]).map((p) => p.id)).toContain(
        created.body.id,
      );
    });

    it('filters by active and hasModerator', async () => {
      const prefix = unique('ProvFilter');
      const withMod = await hotelWithModerator(t, { name: `${prefix} A` });
      const off = await t.hotel({ name: `${prefix} B` });
      expect(
        (
          await (
            await t.admin()
          ).patch(`/api/admin/providers/hotel/${off.id}/deactivate`, {
            reason: 'Test',
          })
        ).status,
      ).toBe(200);
      const ids = async (query: Record<string, string>) =>
        (
          (await providers({ type: 'hotel', search: prefix, ...query })).body
            .items as any[]
        ).map((p) => p.id);
      expect(await ids({ active: 'true' })).toEqual([withMod.hotelId]);
      expect(await ids({ active: 'false' })).toEqual([off.id]);
      expect(await ids({ hasModerator: 'true' })).toEqual([withMod.hotelId]);
      expect(await ids({ hasModerator: 'false' })).toEqual([off.id]);
    });

    it('pages 10 providers per page (GEN-05)', async () => {
      const prefix = unique('ProvPage');
      for (let i = 0; i < 11; i++)
        await t.hotel({ name: `${prefix} ${String(i).padStart(2, '0')}` });
      const first = await providers({ type: 'hotel', search: prefix });
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      const second = await providers({
        type: 'hotel',
        search: prefix,
        page: 2,
      });
      expect((second.body.items as any[]).map((p) => p.name)).toEqual([
        `${prefix} 10`,
      ]);
    });

    it('needs a valid type and valid true/false filters', async () => {
      expect((await providers({})).status).toBe(400);
      expect((await providers({ type: 'resort' })).status).toBe(400);
      expect((await providers({ type: 'hotel', active: 'maybe' })).status).toBe(
        400,
      );
      expect(
        (await providers({ type: 'hotel', hasModerator: 'maybe' })).status,
      ).toBe(400);
    });

    it('is for admins only (ACC-11)', async () => {
      const airline = await airlineWithModerator(t);
      const path = '/api/admin/providers';
      const query = { query: { type: 'airline' } };
      expect((await t.guest().get(path, query)).status).toBe(401);
      expect((await (await t.user()).client.get(path, query)).status).toBe(403);
      expect((await airline.moderator.client.get(path, query)).status).toBe(
        403,
      );
    });
  });
});
