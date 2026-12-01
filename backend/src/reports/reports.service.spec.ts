import { Types } from 'mongoose';
import { ContentType, ReportStatus } from '../common/enums';
import { ReportsService } from './reports.service';

// GEN-10 (Mandatory sheet): "allow an admin to view the list of open reports ... and to hide or
// delete any post, comment, review or itinerary directly". Khaled decision 1 Dec 2026: the
// admin reaches a reported comment through its post and a reported review through its hotel
// (HTL-23: a review belongs to a hotel reservation), so GET /api/admin/reports returns the
// parent id. Only the database (an external boundary) is mocked.

type Doc = Record<string, unknown> & { _id: Types.ObjectId };

function report(contentType: ContentType, contentId: Types.ObjectId) {
  return {
    _id: new Types.ObjectId(),
    reporterId: new Types.ObjectId(),
    reporterName: 'Ramy Reader',
    reporterEmail: 'ramy@example.com',
    contentType,
    contentId,
    contentPreview: 'preview',
    reason: 'Spam',
    status: ReportStatus.Open,
    createdAt: new Date('2026-11-01T10:00:00.000Z'),
  };
}

// A collection that answers find({ _id: { $in } }) from the given documents and counts calls.
function collections(data: Record<string, Doc[]>) {
  const calls: Record<string, number> = {};
  const db = {
    collection: (name: string) => ({
      find: (filter: { _id: { $in: Types.ObjectId[] } }) => {
        calls[name] = (calls[name] ?? 0) + 1;
        const wanted = filter._id.$in.map(String);
        return {
          toArray: () =>
            Promise.resolve(
              (data[name] ?? []).filter((d) => wanted.includes(String(d._id))),
            ),
        };
      },
    }),
  };
  return { db, calls };
}

function serviceWith(
  reports: ReturnType<typeof report>[],
  data: Record<string, Doc[]>,
) {
  const reportModel = {
    find: () => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: () => ({ exec: () => Promise.resolve(reports) }),
          }),
        }),
      }),
    }),
    countDocuments: () => ({ exec: () => Promise.resolve(reports.length) }),
  };
  const { db, calls } = collections(data);
  const service = new ReportsService(
    reportModel as never,
    undefined as never,
    { db } as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
  );
  return { service, calls };
}

describe('ReportsService.listReports parent ids (GEN-10, Khaled decision 1 Dec 2026)', () => {
  it('returns postId, the post of a reported comment', async () => {
    const postId = new Types.ObjectId();
    const commentId = new Types.ObjectId();
    const { service } = serviceWith([report(ContentType.Comment, commentId)], {
      comments: [{ _id: commentId, post: postId }],
      posts: [{ _id: postId }],
    });

    const list = await service.listReports({});

    expect(list.items[0].postId).toBe(postId.toString());
  });

  it('returns hotelId, the hotel of a reported review (HTL-23)', async () => {
    const hotelId = new Types.ObjectId();
    const reviewId = new Types.ObjectId();
    const { service } = serviceWith([report(ContentType.Review, reviewId)], {
      reviews: [{ _id: reviewId, hotel: hotelId }],
      hotels: [{ _id: hotelId }],
    });

    const list = await service.listReports({});

    expect(list.items[0].hotelId).toBe(hotelId.toString());
  });

  // Khaled decision 1 Dec 2026: a deleted or missing parent returns no link field, not an error.
  it('returns no postId when the reported comment no longer exists', async () => {
    const { service } = serviceWith(
      [report(ContentType.Comment, new Types.ObjectId())],
      { comments: [], posts: [] },
    );

    const list = await service.listReports({});

    expect(list.items[0]).not.toHaveProperty('postId');
  });

  it('returns no postId when the post of the reported comment was deleted', async () => {
    const commentId = new Types.ObjectId();
    const { service } = serviceWith([report(ContentType.Comment, commentId)], {
      comments: [{ _id: commentId, post: new Types.ObjectId() }],
      posts: [],
    });

    const list = await service.listReports({});

    expect(list.items[0]).not.toHaveProperty('postId');
  });

  it('returns no hotelId when the hotel of the reported review no longer exists', async () => {
    const reviewId = new Types.ObjectId();
    const { service } = serviceWith([report(ContentType.Review, reviewId)], {
      reviews: [{ _id: reviewId, hotel: new Types.ObjectId() }],
      hotels: [],
    });

    const list = await service.listReports({});

    expect(list.items[0]).not.toHaveProperty('hotelId');
  });

  // Additive (Khaled decision 1 Dec 2026): a post or itinerary report keeps its fields and has
  // no parent id; the existing ReportItem fields are unchanged.
  it('returns no parent id for a reported post or itinerary', async () => {
    const postReport = report(ContentType.Post, new Types.ObjectId());
    const itineraryReport = report(ContentType.Itinerary, new Types.ObjectId());
    const { service, calls } = serviceWith([postReport, itineraryReport], {});

    const list = await service.listReports({});

    expect(list.items[0]).toEqual({
      id: postReport._id.toString(),
      contentType: ContentType.Post,
      contentId: postReport.contentId.toString(),
      contentPreview: 'preview',
      content: {
        type: ContentType.Post,
        id: postReport.contentId.toString(),
        preview: 'preview',
      },
      reporter: {
        id: postReport.reporterId.toString(),
        name: 'Ramy Reader',
        email: 'ramy@example.com',
      },
      reason: 'Spam',
      status: ReportStatus.Open,
      createdAt: postReport.createdAt,
      date: postReport.createdAt,
    });
    expect(list.items[1]).not.toHaveProperty('postId');
    expect(list.items[1]).not.toHaveProperty('hotelId');
    expect(calls).toEqual({});
  });

  // The list is paginated (10 per page): the parents of a page are read in one query per
  // collection, not one per row.
  it('reads the parents of a whole page with one query per collection', async () => {
    const postId = new Types.ObjectId();
    const hotelId = new Types.ObjectId();
    const commentIds = [new Types.ObjectId(), new Types.ObjectId()];
    const reviewIds = [new Types.ObjectId(), new Types.ObjectId()];
    const { service, calls } = serviceWith(
      [
        ...commentIds.map((id) => report(ContentType.Comment, id)),
        ...reviewIds.map((id) => report(ContentType.Review, id)),
      ],
      {
        comments: commentIds.map((_id) => ({ _id, post: postId })),
        posts: [{ _id: postId }],
        reviews: reviewIds.map((_id) => ({ _id, hotel: hotelId })),
        hotels: [{ _id: hotelId }],
      },
    );

    const list = await service.listReports({});

    expect(list.items.map((i) => i.postId ?? i.hotelId)).toEqual([
      postId.toString(),
      postId.toString(),
      hotelId.toString(),
      hotelId.toString(),
    ]);
    expect(calls).toEqual({ comments: 1, posts: 1, reviews: 1, hotels: 1 });
  });
});
