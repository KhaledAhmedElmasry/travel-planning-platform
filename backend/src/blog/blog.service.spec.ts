// F-t-blog-data-4 (Phase 6): unit layer for BlogService (BLG-01, 03-08, 10). The system tests catch these rules
// end to end; here each rule is pinned with the model calls mocked. Expected values come from the sources:
// Excel rows BLG-01..BLG-10 (docs/requirements/Final_ SP1_Reviewed_Requirements UPDATED.xlsx) and the
// description section 6.6 / 8.9. Status codes and messages are not in the sources: labelled "not in source (Q0)".
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- the aggregation pipeline is inspected as plain data */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { BlogService } from './blog.service';
import { PostStatus } from './schemas/post.schema';

type Q = Record<string, jest.Mock>;

/** A chainable mongoose query: every builder method returns the same object, exec() resolves value. */
function q(value: unknown = null): Q {
  const query: Q = {};
  for (const name of ['select', 'lean', 'session', 'sort', 'skip', 'limit']) {
    query[name] = jest.fn().mockReturnValue(query);
  }
  query.exec = jest.fn().mockResolvedValue(value);
  return query;
}

const POST_ID = new Types.ObjectId('665f1c2a9b1e8a0012340001');
const AUTHOR_ID = '665f1c2a9b1e8a0012345678';
const OTHER_ID = '665f1c2a9b1e8a0012345679';
const COMMENT_ID = new Types.ObjectId('665f1c2a9b1e8a0012340002');
const DATE = new Date('2026-11-01T10:00:00.000Z');
const AUTHOR_OID = new Types.ObjectId(AUTHOR_ID);

function setup() {
  const postModel = {
    create: jest.fn(),
    findById: jest.fn(),
    find: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
    countDocuments: jest.fn(),
    aggregate: jest.fn(),
    exists: jest.fn(),
    deleteOne: jest.fn(),
  };
  const commentModel = {
    create: jest.fn().mockResolvedValue([]),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findOneAndDelete: jest.fn(),
    deleteMany: jest.fn(),
  };
  const likeModel = {
    create: jest.fn().mockResolvedValue([]),
    findOneAndDelete: jest.fn(),
    deleteMany: jest.fn(),
  };
  const cleanupModel = {
    findOne: jest.fn(),
    create: jest.fn(),
    deleteOne: jest.fn(),
  };
  const userModel = {
    findById: jest.fn(),
    find: jest.fn(),
    distinct: jest.fn(),
    collection: { name: 'users' },
  };
  const session = { id: 'session' };
  const connection = {
    transaction: jest.fn((fn: (s: unknown) => unknown) => fn(session)),
  };
  const uploadsService = {
    storeImage: jest.fn(),
    removeImage: jest.fn().mockResolvedValue(undefined),
    removeImages: jest.fn().mockResolvedValue(undefined),
  };
  const service = new BlogService(
    postModel as never,
    commentModel as never,
    likeModel as never,
    cleanupModel as never,
    userModel as never,
    connection as never,
    uploadsService as never,
    {} as never,
    {} as never,
  );
  return {
    service,
    postModel,
    commentModel,
    likeModel,
    cleanupModel,
    userModel,
    uploadsService,
    session,
  };
}

function postDoc(over: Record<string, unknown> = {}) {
  return {
    _id: POST_ID,
    author: AUTHOR_OID,
    title: 'Cairo',
    body: 'Body',
    status: PostStatus.Published,
    tags: [],
    hidden: false,
    likeCount: 0,
    commentCount: 0,
    createdAt: DATE,
    updatedAt: DATE,
    ...over,
  };
}

const mona = () => q({ _id: AUTHOR_OID, name: 'Mona' });

describe('BlogService.createPost (BLG-01)', () => {
  // source: BLG-01 "required title and body, optional tags ..., save it as Draft or Publish"
  it('saves the status it is given (draft) with no tags, zero counts and not hidden', async () => {
    const { service, postModel, userModel } = setup();
    userModel.findById.mockReturnValue(mona());
    postModel.create.mockResolvedValue(postDoc({ status: PostStatus.Draft }));

    const result = await service.createPost(AUTHOR_ID, {
      title: 'Cairo',
      body: 'Body',
      status: PostStatus.Draft,
    });

    expect(postModel.create).toHaveBeenCalledWith({
      author: AUTHOR_OID,
      title: 'Cairo',
      body: 'Body',
      status: PostStatus.Draft,
      tags: [],
      hidden: false,
      likeCount: 0,
      commentCount: 0,
    });
    expect(result.status).toBe(PostStatus.Draft);
    expect(result.author).toEqual({ id: AUTHOR_ID, name: 'Mona' });
  });

  // source: BLG-01 "optional tags ... Publish"
  it('keeps the given tags when publishing', async () => {
    const { service, postModel, userModel } = setup();
    userModel.findById.mockReturnValue(mona());
    postModel.create.mockResolvedValue(postDoc({ tags: ['cairo', 'food'] }));

    await service.createPost(AUTHOR_ID, {
      title: 'Cairo',
      body: 'Body',
      status: PostStatus.Published,
      tags: ['cairo', 'food'],
    });

    expect(postModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        status: PostStatus.Published,
        tags: ['cairo', 'food'],
      }),
    );
  });

  // not in source (Q0): 404 for an author account that no longer exists
  it('answers 404 when the author does not exist and creates nothing', async () => {
    const { service, postModel, userModel } = setup();
    userModel.findById.mockReturnValue(q(null));

    await expect(
      service.createPost(AUTHOR_ID, {
        title: 'T',
        body: 'B',
        status: PostStatus.Draft,
      }),
    ).rejects.toThrow(new NotFoundException('Author not found'));
    expect(postModel.create).not.toHaveBeenCalled();
  });
});

describe('BlogService.updatePost (BLG-04, BLG-08)', () => {
  // source: BLG-04 "allow an author to edit ... their own posts"; message not in source (Q0)
  it('refuses an empty change with 400', async () => {
    const { service, postModel } = setup();
    await expect(service.updatePost(POST_ID, AUTHOR_ID, {})).rejects.toThrow(
      new BadRequestException('At least one post field must be provided.'),
    );
    expect(postModel.findById).not.toHaveBeenCalled();
  });

  // source: BLG-04 "edit ... their own posts"; BLG-08 scenario 6 "Only the author can edit tags"
  it('refuses another user with 403 and changes nothing', async () => {
    const { service, postModel } = setup();
    postModel.findById.mockReturnValue(q(postDoc()));
    await expect(
      service.updatePost(POST_ID, OTHER_ID, { title: 'x' }),
    ).rejects.toThrow(new ForbiddenException('Not the author of this post.'));
    expect(postModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown post', async () => {
    const { service, postModel } = setup();
    postModel.findById.mockReturnValue(q(null));
    await expect(
      service.updatePost(POST_ID, AUTHOR_ID, { title: 'x' }),
    ).rejects.toThrow(new NotFoundException('Post not found.'));
  });

  // source: BLG-08 "edit them later": only the sent fields are $set, scoped to the author
  it('sets only the fields that were sent, scoped to the author', async () => {
    const { service, postModel, userModel } = setup();
    postModel.findById.mockReturnValue(q(postDoc()));
    postModel.findOneAndUpdate.mockReturnValue(q(postDoc({ tags: ['new'] })));
    userModel.findById.mockReturnValue(mona());

    const result = await service.updatePost(POST_ID, AUTHOR_ID, {
      tags: ['new'],
    });

    expect(postModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: POST_ID, author: AUTHOR_OID },
      { $set: { tags: ['new'] } },
      { new: true, runValidators: true },
    );
    expect(result.tags).toEqual(['new']);
  });

  // source: BLG-01 scenario 6 "Publishing a Draft later"; an empty tag list is a real change
  it('sets status and an empty tag list when those are sent', async () => {
    const { service, postModel, userModel } = setup();
    postModel.findById.mockReturnValue(
      q(postDoc({ status: PostStatus.Draft })),
    );
    postModel.findOneAndUpdate.mockReturnValue(q(postDoc()));
    userModel.findById.mockReturnValue(mona());

    await service.updatePost(POST_ID, AUTHOR_ID, {
      status: PostStatus.Published,
      tags: [],
    });

    expect(postModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.anything(),
      { $set: { status: PostStatus.Published, tags: [] } },
      expect.anything(),
    );
  });
});

describe('BlogService.likePost / unlikePost (BLG-06)', () => {
  // source: BLG-06 "like a post once ... showing the like count"; description 6.6 "at most once"
  it('likes a published visible post and returns the new count', async () => {
    const { service, postModel, likeModel, session } = setup();
    postModel.findOneAndUpdate.mockReturnValue(q({ likeCount: 5 }));

    const result = await service.likePost(POST_ID, AUTHOR_ID);

    expect(postModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: POST_ID, status: PostStatus.Published, hidden: false },
      { $inc: { likeCount: 1 } },
      { new: true, session },
    );
    expect(likeModel.create).toHaveBeenCalledWith(
      [{ post: POST_ID, user: AUTHOR_OID }],
      { session },
    );
    expect(result).toEqual({ likeCount: 5 });
  });

  // BLG-06 scenario 6 (liking a draft): not in source (Q0), current behavior 404
  it('answers 404 for a draft/hidden/unknown post and records no like', async () => {
    const { service, postModel, likeModel } = setup();
    postModel.findOneAndUpdate.mockReturnValue(q(null));
    await expect(service.likePost(POST_ID, AUTHOR_ID)).rejects.toThrow(
      new NotFoundException('Post not found or not published.'),
    );
    expect(likeModel.create).not.toHaveBeenCalled();
  });

  // BLG-06 scenario 2 "Second like ... refused": status 409 not in source (Q0)
  it('turns a duplicate-key error (second like) into 409', async () => {
    const { service, postModel, likeModel } = setup();
    postModel.findOneAndUpdate.mockReturnValue(q({ likeCount: 1 }));
    likeModel.create.mockRejectedValue({ code: 11000 });
    await expect(service.likePost(POST_ID, AUTHOR_ID)).rejects.toThrow(
      new ConflictException('The user already likes this post.'),
    );
  });

  it('rethrows any other error unchanged', async () => {
    const { service, postModel, likeModel } = setup();
    postModel.findOneAndUpdate.mockReturnValue(q({ likeCount: 1 }));
    const boom = new Error('db down');
    likeModel.create.mockRejectedValue(boom);
    await expect(service.likePost(POST_ID, AUTHOR_ID)).rejects.toBe(boom);
  });

  // source: BLG-06 "and remove the like": count goes down by one
  it('removes the like and returns the lowered count', async () => {
    const { service, postModel, likeModel, session } = setup();
    postModel.exists.mockReturnValue(q({ _id: POST_ID }));
    likeModel.findOneAndDelete.mockReturnValue(q({ _id: 'like' }));
    postModel.findOneAndUpdate.mockReturnValue(q({ likeCount: 3 }));

    const result = await service.unlikePost(POST_ID, AUTHOR_ID);

    expect(likeModel.findOneAndDelete).toHaveBeenCalledWith({
      post: POST_ID,
      user: AUTHOR_OID,
    });
    expect(postModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: POST_ID, likeCount: { $gt: 0 } },
      { $inc: { likeCount: -1 } },
      { new: true, session },
    );
    expect(result).toEqual({ likeCount: 3 });
  });

  // BLG-06 scenario 4 (removing a like that does not exist): not in source (Q0), current 404
  it('answers 404 when the user had no like, without touching the count', async () => {
    const { service, postModel, likeModel } = setup();
    postModel.exists.mockReturnValue(q({ _id: POST_ID }));
    likeModel.findOneAndDelete.mockReturnValue(q(null));
    await expect(service.unlikePost(POST_ID, AUTHOR_ID)).rejects.toThrow(
      new NotFoundException('Post not found, or the user has not liked it.'),
    );
    expect(postModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown post before looking for the like', async () => {
    const { service, postModel, likeModel } = setup();
    postModel.exists.mockReturnValue(q(null));
    await expect(service.unlikePost(POST_ID, AUTHOR_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(likeModel.findOneAndDelete).not.toHaveBeenCalled();
  });

  // not in source (Q0): guard against a counter that is already 0
  it('answers 500 when the like existed but the counter was already 0', async () => {
    const { service, postModel, likeModel } = setup();
    postModel.exists.mockReturnValue(q({ _id: POST_ID }));
    likeModel.findOneAndDelete.mockReturnValue(q({ _id: 'like' }));
    postModel.findOneAndUpdate.mockReturnValue(q(null));
    await expect(service.unlikePost(POST_ID, AUTHOR_ID)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});

describe('BlogService comments (BLG-05, BLG-07)', () => {
  // source: BLG-05 "comment on a published post"; trimming not in source (Q0)
  it('counts +1 on a published visible post and stores the trimmed text, not hidden', async () => {
    const { service, postModel, commentModel, session } = setup();
    postModel.findOneAndUpdate.mockReturnValue(q({ _id: POST_ID }));

    await service.createComment(POST_ID, AUTHOR_ID, { text: '  Helpful!  ' });

    expect(postModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: POST_ID, status: PostStatus.Published, hidden: false },
      { $inc: { commentCount: 1 } },
      { session },
    );
    expect(commentModel.create).toHaveBeenCalledWith(
      [
        {
          post: POST_ID,
          author: AUTHOR_OID,
          text: 'Helpful!',
          hidden: false,
        },
      ],
      { session },
    );
  });

  // source: BLG-05 scenario 4 "Commenting on a draft refused"; 404 not in source (Q0)
  it('answers 404 for a draft, hidden or unknown post and stores no comment', async () => {
    const { service, postModel, commentModel } = setup();
    postModel.findOneAndUpdate.mockReturnValue(q(null));
    await expect(
      service.createComment(POST_ID, AUTHOR_ID, { text: 'x' }),
    ).rejects.toThrow(
      new NotFoundException('Post not found or not published.'),
    );
    expect(commentModel.create).not.toHaveBeenCalled();
  });

  // source: BLG-07 "edit ... their own comments"
  it('updates the own comment with the trimmed text', async () => {
    const { service, commentModel, userModel } = setup();
    const comment = {
      _id: COMMENT_ID,
      author: AUTHOR_OID,
      text: 'New',
      createdAt: DATE,
      updatedAt: DATE,
    };
    commentModel.findById.mockReturnValue(q(comment));
    commentModel.findOneAndUpdate.mockReturnValue(q(comment));
    userModel.findById.mockReturnValue(mona());

    const result = await service.updateComment(COMMENT_ID, AUTHOR_ID, {
      text: ' New ',
    });

    expect(commentModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: COMMENT_ID, author: AUTHOR_OID },
      { $set: { text: 'New' } },
      { new: true, runValidators: true },
    );
    expect(result).toEqual({
      id: COMMENT_ID.toString(),
      author: { id: AUTHOR_ID, name: 'Mona' },
      text: 'New',
      createdAt: DATE,
      updatedAt: DATE,
    });
  });

  // source: BLG-07 scenario 3 "Editing ... another user's comment refused"; 403 not in source (Q0)
  it("refuses editing another user's comment with 403", async () => {
    const { service, commentModel } = setup();
    commentModel.findById.mockReturnValue(
      q({ _id: COMMENT_ID, author: AUTHOR_OID }),
    );
    await expect(
      service.updateComment(COMMENT_ID, OTHER_ID, { text: 'x' }),
    ).rejects.toThrow(
      new ForbiddenException('Not the author of this comment.'),
    );
    expect(commentModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('answers 404 when editing an unknown comment', async () => {
    const { service, commentModel } = setup();
    commentModel.findById.mockReturnValue(q(null));
    await expect(
      service.updateComment(COMMENT_ID, AUTHOR_ID, { text: 'x' }),
    ).rejects.toThrow(new NotFoundException('Comment not found.'));
  });

  // source: BLG-07 "delete their own comments"; the post's comment count goes down by one
  it('deletes the own comment and lowers the post comment count by one', async () => {
    const { service, commentModel, postModel, session } = setup();
    commentModel.findById.mockReturnValue(q({ author: AUTHOR_OID }));
    commentModel.findOneAndDelete.mockReturnValue(
      q({ post: POST_ID, hidden: false }),
    );
    postModel.findOneAndUpdate.mockReturnValue(q({ _id: POST_ID }));

    await service.deleteComment(COMMENT_ID, AUTHOR_ID);

    expect(postModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: POST_ID, commentCount: { $gt: 0 } },
      { $inc: { commentCount: -1 } },
      { new: true, session },
    );
  });

  // GEN-10 (code comment): a hidden comment was already taken off the count; it must not drop twice
  it('does not lower the count when the deleted comment was hidden', async () => {
    const { service, commentModel, postModel } = setup();
    commentModel.findById.mockReturnValue(q({ author: AUTHOR_OID }));
    commentModel.findOneAndDelete.mockReturnValue(
      q({ post: POST_ID, hidden: true }),
    );

    await service.deleteComment(COMMENT_ID, AUTHOR_ID);

    expect(postModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  // source: BLG-07 scenario 3 "deleting another user's comment refused"; 403 not in source (Q0)
  it("refuses deleting another user's comment with 403", async () => {
    const { service, commentModel } = setup();
    commentModel.findById.mockReturnValue(q({ author: AUTHOR_OID }));
    await expect(service.deleteComment(COMMENT_ID, OTHER_ID)).rejects.toThrow(
      new ForbiddenException('Not the author of this comment.'),
    );
    expect(commentModel.findOneAndDelete).not.toHaveBeenCalled();
  });

  // not in source (Q0): counter inconsistent while the post still exists -> 500
  it('answers 500 when the post exists but its comment count was already 0', async () => {
    const { service, commentModel, postModel } = setup();
    commentModel.findById.mockReturnValue(q({ author: AUTHOR_OID }));
    commentModel.findOneAndDelete.mockReturnValue(
      q({ post: POST_ID, hidden: false }),
    );
    postModel.findOneAndUpdate.mockReturnValue(q(null));
    postModel.exists.mockReturnValue(q({ _id: POST_ID }));
    await expect(
      service.deleteComment(COMMENT_ID, AUTHOR_ID),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('removes an orphaned comment (post gone) without an error', async () => {
    const { service, commentModel, postModel } = setup();
    commentModel.findById.mockReturnValue(q({ author: AUTHOR_OID }));
    commentModel.findOneAndDelete.mockReturnValue(
      q({ post: POST_ID, hidden: false }),
    );
    postModel.findOneAndUpdate.mockReturnValue(q(null));
    postModel.exists.mockReturnValue(q(null));
    await expect(
      service.deleteComment(COMMENT_ID, AUTHOR_ID),
    ).resolves.toBeUndefined();
  });
});

describe('BlogService.listMine (BLG-03)', () => {
  // source: BLG-03 "list their own posts, including drafts, with title, status, date, like count and comment count";
  // GEN-05 page size 10; newest first not in source (Q0)
  it('filters by the author only (drafts included), pages 10 per page and maps the row', async () => {
    const { service, postModel } = setup();
    const find = q([
      postDoc({ status: PostStatus.Draft, likeCount: 2, commentCount: 3 }),
    ]);
    postModel.find.mockReturnValue(find);
    postModel.countDocuments.mockReturnValue(q(11));

    const result = await service.listMine(AUTHOR_ID, 2);

    expect(postModel.find).toHaveBeenCalledWith({ author: AUTHOR_OID });
    expect(find.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(find.skip).toHaveBeenCalledWith(10);
    expect(find.limit).toHaveBeenCalledWith(10);
    expect(result.items).toEqual([
      {
        id: POST_ID.toString(),
        title: 'Cairo',
        status: PostStatus.Draft,
        date: DATE,
        likeCount: 2,
        commentCount: 3,
      },
    ]);
    expect(result.total).toBe(11);
    expect(result.page).toBe(2);
  });

  it('adds the status filter only when one is given', async () => {
    const { service, postModel } = setup();
    postModel.find.mockReturnValue(q([]));
    postModel.countDocuments.mockReturnValue(q(0));

    await service.listMine(AUTHOR_ID, 1, PostStatus.Draft);

    expect(postModel.find).toHaveBeenCalledWith({
      author: AUTHOR_OID,
      status: PostStatus.Draft,
    });
  });
});

describe('BlogService.listPublishedByTag (BLG-08)', () => {
  // source: BLG-08 "tags (max 30 characters each)"; 400 message not in source (Q0)
  it.each([['   '], ['a'.repeat(31)]])(
    'rejects the tag %j with 400',
    async (tag) => {
      const { service } = setup();
      await expect(service.listPublishedByTag(tag)).rejects.toThrow(
        new BadRequestException('Tag must be between 1 and 30 characters.'),
      );
    },
  );

  // source: BLG-08 scenario 5 "Clicking a tag lists matching (published) posts"; hidden/deactivated authors not listed
  it('lists only published, not hidden posts of non-deactivated authors, matching the tag exactly', async () => {
    const { service, postModel, userModel } = setup();
    const deactivated = [new Types.ObjectId(OTHER_ID)];
    userModel.distinct.mockReturnValue(q(deactivated));
    const find = q([postDoc({ body: 'x'.repeat(250), tags: ['c.iro'] })]);
    postModel.find.mockReturnValue(find);
    postModel.countDocuments.mockReturnValue(q(1));
    userModel.find.mockReturnValue(q([{ _id: AUTHOR_OID, name: 'Mona' }]));

    const result = await service.listPublishedByTag(' c.iro ', 1);

    expect(postModel.find).toHaveBeenCalledWith({
      status: PostStatus.Published,
      hidden: false,
      author: { $nin: deactivated },
      tags: { $regex: '^c\\.iro$', $options: 'i' },
    });
    expect(result.items[0].excerpt).toHaveLength(200);
    expect(result.items[0].author).toEqual({ id: AUTHOR_ID, name: 'Mona' });
  });

  it('accepts a tag of exactly 30 characters', async () => {
    const { service, postModel, userModel } = setup();
    userModel.distinct.mockReturnValue(q([]));
    postModel.find.mockReturnValue(q([]));
    postModel.countDocuments.mockReturnValue(q(0));
    await expect(service.listPublishedByTag('a'.repeat(30))).resolves.toEqual(
      expect.objectContaining({ items: [], total: 0 }),
    );
  });

  // GEN-05 page size 10
  it('skips 10 posts for page 2', async () => {
    const { service, postModel, userModel } = setup();
    userModel.distinct.mockReturnValue(q([]));
    const find = q([]);
    postModel.find.mockReturnValue(find);
    postModel.countDocuments.mockReturnValue(q(11));
    await service.listPublishedByTag('cairo', 2);
    expect(find.skip).toHaveBeenCalledWith(10);
    expect(find.limit).toHaveBeenCalledWith(10);
  });
});

describe('BlogService.listPublished (BLG-02, BLG-08, BLG-09)', () => {
  type Stage = Record<string, any>;
  async function pipelineOf(
    service: BlogService,
    postModel: { aggregate: jest.Mock },
    query: object,
  ): Promise<Stage[]> {
    postModel.aggregate.mockReturnValue(q([{ items: [], metadata: [] }]));
    await service.listPublished(query);
    return postModel.aggregate.mock.calls[0][0] as Stage[];
  }

  // source: BLG-02 "published posts filterable by tag", BLG-09 "published (non-hidden) posts"; newest first without keyword
  it('without keyword matches published visible posts and sorts newest first, page 1 skip 0', async () => {
    const { service, postModel } = setup();
    const pipeline = await pipelineOf(service, postModel, {});
    expect(pipeline[0]).toEqual({
      $match: { status: PostStatus.Published, hidden: false },
    });
    const facet = pipeline[pipeline.length - 1].$facet.items;
    expect(facet[0]).toEqual({ $sort: { createdAt: -1, _id: -1 } });
    expect(facet[1]).toEqual({ $skip: 0 });
    expect(facet[2]).toEqual({ $limit: 10 });
  });

  // BLG-02 "filterable by tag"; case-insensitive exact match not in source (Q0)
  it('filters by tag with an escaped, anchored, case-insensitive regex', async () => {
    const { service, postModel } = setup();
    const pipeline = await pipelineOf(service, postModel, { tag: 'a+b' });
    expect(pipeline[0].$match.tags).toEqual({
      $regex: '^a\\+b$',
      $options: 'i',
    });
  });

  // source: BLG-09 "keyword in title, tags or author name ... ordered by interaction score (likes + comments)
  // descending, with newest first as a tie-breaker"
  it('with a keyword searches title, tags and author name and sorts by likes+comments then newest', async () => {
    const { service, postModel } = setup();
    const pipeline = await pipelineOf(service, postModel, { keyword: 'ca.ro' });
    const search = pipeline.find((s) => s.$match?.$or)!;
    expect(search.$match.$or).toEqual([
      { title: { $regex: 'ca\\.ro', $options: 'i' } },
      { tags: { $regex: 'ca\\.ro', $options: 'i' } },
      { 'authorRecord.name': { $regex: 'ca\\.ro', $options: 'i' } },
    ]);
    const score = pipeline.find((s) => s.$addFields)!;
    expect(score.$addFields.interactionScore).toEqual({
      $add: [{ $ifNull: ['$likeCount', 0] }, { $ifNull: ['$commentCount', 0] }],
    });
    const facet = pipeline[pipeline.length - 1].$facet.items;
    expect(facet[0]).toEqual({
      $sort: { interactionScore: -1, createdAt: -1, _id: -1 },
    });
  });

  // source: BLG-02 "title, author, date, ... excerpt"; deactivated authors' posts not listed (ACC-12)
  it('drops deactivated authors and projects the author, date and a 200-character excerpt', async () => {
    const { service, postModel } = setup();
    const pipeline = await pipelineOf(service, postModel, {});
    expect(pipeline).toContainEqual({
      $match: { 'authorRecord.status': { $ne: 'deactivated' } },
    });
    const project = pipeline[pipeline.length - 1].$facet.items[3].$project;
    expect(project.excerpt).toEqual({ $substrCP: ['$body', 0, 200] });
    expect(project.date).toBe('$createdAt');
    expect(project.author).toEqual({
      id: { $toString: '$author' },
      name: '$authorRecord.name',
    });
  });

  // GEN-05 page size 10: page 3 skips 20; "no results" gives an empty page
  it('skips 20 for page 3 and returns an empty list with total 0 when nothing matches', async () => {
    const { service, postModel } = setup();
    postModel.aggregate.mockReturnValue(q([{ items: [], metadata: [] }]));
    const result = await service.listPublished({ page: 3 });
    const facet = postModel.aggregate.mock.calls[0][0].at(-1).$facet.items;
    expect(facet[1]).toEqual({ $skip: 20 });
    expect(result).toEqual(
      expect.objectContaining({ items: [], total: 0, page: 3 }),
    );
  });
});

describe('BlogService images (BLG-10, GEN-08)', () => {
  const file = {} as Express.Multer.File;
  const lean = (images: unknown[] = []) => q({ author: AUTHOR_OID, images });

  // source: BLG-10 "Non-author refused"; 403 not in source (Q0)
  it('refuses a non-author with 403 before storing anything', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(lean());
    await expect(
      service.attachPostImage(POST_ID, OTHER_ID, file),
    ).rejects.toThrow(new ForbiddenException('Not the author of this post.'));
    expect(uploadsService.storeImage).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown post', async () => {
    const { service, postModel } = setup();
    postModel.findById.mockReturnValue(q(null));
    await expect(
      service.attachPostImage(POST_ID, AUTHOR_ID, file),
    ).rejects.toThrow(new NotFoundException('Post not found.'));
  });

  // source: GEN-08 "up to 5 images per post": a 6th image is rejected without storing the file
  it('rejects the 6th image with 400 without storing the file', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(
      lean([1, 2, 3, 4, 5].map((n) => ({ id: `i${n}` }))),
    );
    await expect(
      service.attachPostImage(POST_ID, AUTHOR_ID, file),
    ).rejects.toThrow(
      new BadRequestException(
        'Not JPG/PNG, larger than 5 MB, or the post already has 5 images.',
      ),
    );
    expect(uploadsService.storeImage).not.toHaveBeenCalled();
  });

  // source: BLG-10 "attach images"; the 5th is allowed: the update filter requires no 5th element yet
  it('attaches the 5th image, pushing id, url and storage key, guarded by "no 5th image yet"', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(
      lean([1, 2, 3, 4].map((n) => ({ id: `i${n}` }))),
    );
    uploadsService.storeImage.mockResolvedValue({
      id: 'i5',
      url: '/u/i5.png',
      storageKey: 'k5',
    });
    postModel.findOneAndUpdate.mockReturnValue(q({ _id: POST_ID }));

    const result = await service.attachPostImage(POST_ID, AUTHOR_ID, file);

    expect(postModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: POST_ID, author: AUTHOR_OID, 'images.4': { $exists: false } },
      { $push: { images: { id: 'i5', url: '/u/i5.png', storageKey: 'k5' } } },
    );
    expect(result).toEqual({ id: 'i5', url: '/u/i5.png' });
  });

  // race: another upload filled the post; the stored file is removed again
  it('removes the stored file and answers 400 when the post filled up meanwhile', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(lean());
    uploadsService.storeImage.mockResolvedValue({
      id: 'i',
      url: '/u',
      storageKey: 'k',
    });
    postModel.findOneAndUpdate.mockReturnValue(q(null));
    postModel.exists.mockResolvedValue({ _id: POST_ID });
    await expect(
      service.attachPostImage(POST_ID, AUTHOR_ID, file),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(uploadsService.removeImage).toHaveBeenCalledWith('k');
  });

  it('removes the stored file and answers 404 when the post vanished meanwhile', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(lean());
    uploadsService.storeImage.mockResolvedValue({
      id: 'i',
      url: '/u',
      storageKey: 'k',
    });
    postModel.findOneAndUpdate.mockReturnValue(q(null));
    postModel.exists.mockResolvedValue(null);
    await expect(
      service.attachPostImage(POST_ID, AUTHOR_ID, file),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(uploadsService.removeImage).toHaveBeenCalledWith('k');
  });

  it('removes the stored file and rethrows when the database update fails', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(lean());
    uploadsService.storeImage.mockResolvedValue({
      id: 'i',
      url: '/u',
      storageKey: 'k',
    });
    const boom = new Error('db');
    const failing = q();
    failing.exec.mockRejectedValue(boom);
    postModel.findOneAndUpdate.mockReturnValue(failing);
    await expect(
      service.attachPostImage(POST_ID, AUTHOR_ID, file),
    ).rejects.toBe(boom);
    expect(uploadsService.removeImage).toHaveBeenCalledWith('k');
  });

  // source: BLG-10 "and remove them"
  it('removes an image: pulls it from the post, then deletes the file', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(
      lean([{ id: 'img1', storageKey: 'k1' }]),
    );
    postModel.updateOne.mockReturnValue(q({ modifiedCount: 1 }));

    await service.removePostImage(POST_ID, 'img1', AUTHOR_ID);

    expect(postModel.updateOne).toHaveBeenCalledWith(
      { _id: POST_ID, author: AUTHOR_OID, 'images.id': 'img1' },
      { $pull: { images: { id: 'img1' } } },
    );
    expect(uploadsService.removeImage).toHaveBeenCalledWith('k1');
  });

  // source: BLG-10 "Non-author refused"
  it('refuses a non-author removing an image with 403 and keeps the file', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(
      lean([{ id: 'img1', storageKey: 'k1' }]),
    );
    await expect(
      service.removePostImage(POST_ID, 'img1', OTHER_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(postModel.updateOne).not.toHaveBeenCalled();
    expect(uploadsService.removeImage).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown image id and keeps every file', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(
      lean([{ id: 'img1', storageKey: 'k1' }]),
    );
    await expect(
      service.removePostImage(POST_ID, 'nope', AUTHOR_ID),
    ).rejects.toThrow(new NotFoundException('Post or image not found.'));
    expect(uploadsService.removeImage).not.toHaveBeenCalled();
  });

  it('keeps the file when another request already pulled the image (modifiedCount 0)', async () => {
    const { service, postModel, uploadsService } = setup();
    postModel.findById.mockReturnValue(
      lean([{ id: 'img1', storageKey: 'k1' }]),
    );
    postModel.updateOne.mockReturnValue(q({ modifiedCount: 0 }));
    await expect(
      service.removePostImage(POST_ID, 'img1', AUTHOR_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(uploadsService.removeImage).not.toHaveBeenCalled();
  });
});

describe('BlogService.deletePost (BLG-04)', () => {
  // source: BLG-04 "delete their own posts"; 403 not in source (Q0)
  it('refuses another user with 403 and deletes nothing', async () => {
    const { service, postModel, commentModel, cleanupModel } = setup();
    cleanupModel.findOne.mockReturnValue(q(null));
    postModel.findById.mockReturnValue(q(postDoc({ images: [] })));
    await expect(service.deletePost(POST_ID, OTHER_ID)).rejects.toThrow(
      new ForbiddenException('Not the author of this post.'),
    );
    expect(postModel.deleteOne).not.toHaveBeenCalled();
    expect(commentModel.deleteMany).not.toHaveBeenCalled();
  });

  // BLG-04 scenario 5 (what happens to comments/likes on delete) is UNSPECIFIED: not in source (Q0), current: removed
  it('deletes the post with its comments and likes and removes the image files', async () => {
    const {
      service,
      postModel,
      commentModel,
      likeModel,
      cleanupModel,
      uploadsService,
      session,
    } = setup();
    cleanupModel.findOne.mockReturnValue(q(null));
    postModel.findById.mockReturnValue(
      q(postDoc({ images: [{ storageKey: 'k1' }, { storageKey: 'k2' }] })),
    );
    cleanupModel.create.mockResolvedValue([]);
    commentModel.deleteMany.mockReturnValue(q({}));
    likeModel.deleteMany.mockReturnValue(q({}));
    postModel.deleteOne.mockReturnValue(q({ deletedCount: 1 }));
    cleanupModel.deleteOne.mockReturnValue(q({}));

    await service.deletePost(POST_ID, AUTHOR_ID);

    expect(commentModel.deleteMany).toHaveBeenCalledWith(
      { post: POST_ID },
      { session },
    );
    expect(likeModel.deleteMany).toHaveBeenCalledWith(
      { post: POST_ID },
      { session },
    );
    expect(postModel.deleteOne).toHaveBeenCalledWith(
      { _id: POST_ID, author: AUTHOR_OID },
      { session },
    );
    expect(uploadsService.removeImages).toHaveBeenCalledWith(['k1', 'k2']);
    expect(cleanupModel.deleteOne).toHaveBeenCalled();
  });

  it('answers 500 asking to retry when the image cleanup fails, keeping the cleanup record', async () => {
    const {
      service,
      postModel,
      commentModel,
      likeModel,
      cleanupModel,
      uploadsService,
    } = setup();
    cleanupModel.findOne.mockReturnValue(q(null));
    postModel.findById.mockReturnValue(
      q(postDoc({ images: [{ storageKey: 'k1' }] })),
    );
    cleanupModel.create.mockResolvedValue([]);
    commentModel.deleteMany.mockReturnValue(q({}));
    likeModel.deleteMany.mockReturnValue(q({}));
    postModel.deleteOne.mockReturnValue(q({ deletedCount: 1 }));
    uploadsService.removeImages.mockRejectedValue(new Error('disk'));

    await expect(service.deletePost(POST_ID, AUTHOR_ID)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(cleanupModel.deleteOne).not.toHaveBeenCalled();
  });
});
