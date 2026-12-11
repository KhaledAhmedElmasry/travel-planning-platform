import { Types } from 'mongoose';
import { AuditAction, ContentType, ReportStatus } from '../../common/enums';
import { PostStatus } from '../../blog/schemas/post.schema';
import { FavouriteType } from '../../favourites/schemas/favourite.schema';
import { HotelRef } from './hotels';
import { ItineraryRef } from './itineraries';
import { Notice, ReviewRef } from './bookings';
import { Rng, seedId } from './rng';
import {
  COMMENT_TEXTS,
  NOTIFICATION_TEXTS,
  POST_SENTENCES,
  POST_TAGS,
  POST_TOPICS,
  REPORT_REASONS,
} from './text';
import { DAY_MS, Doc, HOUR_MS, SliceContext, addDays } from './types';

// Blog posts, comments, likes, reports, audit logs, favourites and notifications of one slice
// (BLG-01..BLG-11, GEN-10, ACC-17, FAV, NOT). Counters (likeCount, commentCount) are computed from the
// documents made here, and content hidden by a report is really hidden, so the data is consistent.

export interface CommunityResult {
  posts: Doc[];
  comments: Doc[];
  likes: Doc[];
  reports: Doc[];
  auditLogs: Doc[];
  favourites: Doc[];
  notifications: Doc[];
}

function preview(text: string): string {
  return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

export function generateCommunity(
  ctx: SliceContext,
  itineraries: ItineraryRef[],
  hotelRefs: HotelRef[],
  reviews: ReviewRef[],
  notices: Notice[],
): CommunityResult {
  const { slice, sizes, owners, ref, today } = ctx;
  const result: CommunityResult = {
    posts: [],
    comments: [],
    likes: [],
    reports: [],
    auditLogs: [],
    favourites: [],
    notifications: [],
  };
  const users = owners.users;
  if (users.length === 0) return result;

  // ----- posts
  const myItineraries = new Map<string, ItineraryRef[]>();
  for (const it of itineraries) {
    const key = it.userId.toHexString();
    myItineraries.set(key, [...(myItineraries.get(key) ?? []), it]);
  }
  for (let i = 0; i < sizes.posts; i++) {
    const rng = new Rng(`post:${slice}:${i}`);
    const author = rng.pick(users);
    const city = ref.cities.length > 0 ? rng.pick(ref.cities) : null;
    const status = rng.chance(0.9) ? PostStatus.Published : PostStatus.Draft;
    const paragraphs = Array.from({ length: rng.int(2, 4) }, () =>
      rng.sample(POST_SENTENCES, rng.int(3, 5)).join(' '),
    );
    const tags = [
      ...new Set([
        ...rng.sample(POST_TAGS, rng.int(1, 4)),
        ...(city ? [city.cityId.replace(/_/g, '-')] : []),
      ]),
    ].slice(0, 5);
    const own = myItineraries.get(author.id.toHexString()) ?? [];
    const createdAt = new Date(
      today.getTime() - rng.int(1, 365) * DAY_MS - rng.int(1, 20) * HOUR_MS,
    );
    result.posts.push({
      _id: seedId(`post:${slice}:${i}`),
      author: author.id,
      title: `${rng.pick(POST_TOPICS)} ${city ? city.name : 'the city'}`,
      body: paragraphs.join('\n\n'),
      status,
      tags,
      images: [],
      itinerary: own.length > 0 && rng.chance(0.25) ? rng.pick(own).id : null,
      hidden: false,
      likeCount: 0,
      commentCount: 0,
      createdAt,
      updatedAt: createdAt,
      __v: 0,
    });
  }
  const published = result.posts.filter(
    (p) => p.status === PostStatus.Published,
  );

  // ----- likes (one per user and post, BLG-04)
  if (published.length > 0) {
    const rng = new Rng(`likes:${slice}`);
    const seen = new Set<string>();
    for (
      let n = 0, tries = 0;
      n < sizes.likes && tries < sizes.likes * 3;
      tries++
    ) {
      const post = rng.pick(published);
      const user = rng.pick(users);
      const key = `${post._id.toHexString()}:${user.id.toHexString()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const at = new Date(
        Math.min(
          (post.createdAt as Date).getTime() + rng.int(1, 3000) * HOUR_MS,
          today.getTime() - HOUR_MS,
        ),
      );
      result.likes.push({
        _id: seedId(`like:${slice}:${n}`),
        post: post._id,
        user: user.id,
        createdAt: at,
        updatedAt: at,
        __v: 0,
      });
      post.likeCount = (post.likeCount as number) + 1;
      n++;
    }

    // ----- comments (BLG-05)
    const crng = new Rng(`comments:${slice}`);
    for (let n = 0; n < sizes.comments; n++) {
      const post = crng.pick(published);
      const author = crng.pick(users);
      const at = new Date(
        Math.min(
          (post.createdAt as Date).getTime() + crng.int(1, 2000) * HOUR_MS,
          today.getTime() - HOUR_MS,
        ),
      );
      result.comments.push({
        _id: seedId(`comment:${slice}:${n}`),
        post: post._id,
        author: author.id,
        text: crng.pick(COMMENT_TEXTS),
        hidden: crng.chance(0.03),
        createdAt: at,
        updatedAt: at,
        __v: 0,
      });
    }
  }

  // ----- reports and the audit log of their resolution (BLG-08, GEN-10, ACC-17)
  const admin = owners.admins[0];
  const rrng = new Rng(`reports:${slice}`);
  const reportKeys = new Set<string>();
  const publicItineraries = itineraries.filter((it) => it.isPublic);
  for (
    let n = 0, tries = 0;
    n < sizes.reports && tries < sizes.reports * 4;
    tries++
  ) {
    const reporter = rrng.pick(users);
    const type = rrng.weighted([
      [ContentType.Post, 40],
      [ContentType.Comment, 30],
      [ContentType.Review, 15],
      [ContentType.Itinerary, 15],
    ] as const);
    let target: { id: Types.ObjectId; text: string; doc?: Doc } | null = null;
    if (type === ContentType.Post && published.length > 0) {
      const p = rrng.pick(published);
      target = { id: p._id, text: String(p.title), doc: p };
    } else if (type === ContentType.Comment && result.comments.length > 0) {
      const c = rrng.pick(result.comments);
      target = { id: c._id, text: String(c.text), doc: c };
    } else if (type === ContentType.Review && reviews.length > 0) {
      const r = rrng.pick(reviews);
      target = {
        id: r.doc._id,
        text: typeof r.doc.text === 'string' ? r.doc.text : 'Review',
      };
    } else if (type === ContentType.Itinerary && publicItineraries.length > 0) {
      const it = rrng.pick(publicItineraries);
      target = { id: it.id, text: it.title };
    }
    if (!target) continue;
    const key = `${reporter.id.toHexString()}:${type}:${target.id.toHexString()}`;
    if (reportKeys.has(key)) continue;
    reportKeys.add(key);

    let status = rrng.weighted([
      [ReportStatus.Open, 50],
      [ReportStatus.Dismissed, 20],
      [ReportStatus.ContentHidden, 30],
    ] as const);
    // Only an admin can resolve a report; only posts and comments can be hidden here (a hidden review would
    // need a new hotel rating, an itinerary has no "hidden" field).
    if (!admin || (status === ReportStatus.ContentHidden && !target.doc))
      status = ReportStatus.Open;
    const createdAt = new Date(today.getTime() - rrng.int(1, 60) * DAY_MS);
    const resolvedAt =
      status === ReportStatus.Open
        ? null
        : new Date(createdAt.getTime() + rrng.int(2, 72) * HOUR_MS);
    const id = seedId(`report:${slice}:${n}`);
    const note =
      status === ReportStatus.Dismissed
        ? 'No rule was broken.'
        : status === ReportStatus.ContentHidden
          ? 'Hidden after review.'
          : null;
    result.reports.push({
      _id: id,
      reporterId: reporter.id,
      reporterName: reporter.name,
      reporterEmail: reporter.email,
      contentType: type,
      contentId: target.id,
      contentPreview: preview(target.text),
      reason: rrng.pick(REPORT_REASONS),
      status,
      resolvedBy: status === ReportStatus.Open ? null : admin.id,
      resolvedAt,
      resolutionNote: note,
      createdAt,
      updatedAt: resolvedAt ?? createdAt,
      __v: 0,
    });
    if (status === ReportStatus.ContentHidden && target.doc)
      target.doc.hidden = true;
    if (status !== ReportStatus.Open) {
      result.auditLogs.push({
        _id: seedId(`audit:${slice}:${n}`),
        adminId: admin.id,
        adminName: admin.name,
        adminEmail: admin.email,
        action:
          status === ReportStatus.Dismissed
            ? AuditAction.DismissReport
            : AuditAction.HideContent,
        targetType: 'report',
        targetId: id.toHexString(),
        reason: note,
        details: { contentType: type, contentId: target.id.toHexString() },
        createdAt: resolvedAt,
        updatedAt: resolvedAt,
        __v: 0,
      });
    }
    n++;
  }
  // Counters of visible comments (a hidden comment is not counted, GEN-10).
  const visible = new Map<string, number>();
  for (const c of result.comments) {
    if (c.hidden === true) continue;
    const key = (c.post as Types.ObjectId).toHexString();
    visible.set(key, (visible.get(key) ?? 0) + 1);
  }
  for (const post of result.posts)
    post.commentCount = visible.get(post._id.toHexString()) ?? 0;

  // ----- favourites (unique per user, type and target)
  const frng = new Rng(`favourites:${slice}`);
  const favKeys = new Set<string>();
  const hotels = hotelRefs.filter((h) => h.doc.active === true);
  for (
    let n = 0, tries = 0;
    n < sizes.favourites && tries < sizes.favourites * 3;
    tries++
  ) {
    const user = frng.pick(users);
    const type =
      publicItineraries.length > 0 && (hotels.length === 0 || frng.chance(0.3))
        ? FavouriteType.Itinerary
        : FavouriteType.Hotel;
    if (type === FavouriteType.Hotel && hotels.length === 0) break;
    const target =
      type === FavouriteType.Hotel
        ? frng.pick(hotels).id
        : frng.pick(publicItineraries).id;
    const key = `${user.id.toHexString()}:${type}:${target.toHexString()}`;
    if (favKeys.has(key)) continue;
    favKeys.add(key);
    const at = new Date(today.getTime() - frng.int(1, 200) * DAY_MS);
    result.favourites.push({
      _id: seedId(`favourite:${slice}:${n}`),
      userId: user.id,
      type,
      targetId: target,
      createdAt: at,
      updatedAt: at,
      __v: 0,
    });
    n++;
  }

  // ----- notifications: one per booking event, plus general ones up to the planned size
  const nrng = new Rng(`notifications:${slice}`);
  const make = (
    n: number,
    userId: Types.ObjectId,
    kind: keyof typeof NOTIFICATION_TEXTS,
    at: Date,
    link: string | null,
  ): Doc => {
    const [title, message] = NOTIFICATION_TEXTS[kind];
    const read =
      today.getTime() - at.getTime() > 30 * DAY_MS
        ? nrng.chance(0.9)
        : nrng.chance(0.3);
    return {
      _id: seedId(`notification:${slice}:${n}`),
      userId,
      title,
      message,
      type: kind === 'general' ? 'general' : 'booking',
      read,
      readAt: read ? new Date(at.getTime() + nrng.int(1, 48) * HOUR_MS) : null,
      link,
      createdAt: at,
      updatedAt: at,
      __v: 0,
    };
  };
  notices.forEach((notice, n) => {
    result.notifications.push(
      make(n, notice.userId, notice.kind, notice.at, notice.link),
    );
  });
  for (let n = result.notifications.length; n < sizes.notifications; n++) {
    const user = nrng.pick(users);
    result.notifications.push(
      make(n, user.id, 'general', addDays(today, -nrng.int(1, 90)), '/blog'),
    );
  }
  return result;
}
