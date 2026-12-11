import { Types } from 'mongoose';
import { TransportMode } from '../../common/enums';
import { BudgetCategory } from '../../itineraries/schemas/itinerary.schema';
import { Rng, seedId } from './rng';
import {
  ACTIVITY_DESCRIPTIONS,
  ACTIVITY_NAMES,
  DAY_NOTES,
  ITINERARY_TITLES,
} from './text';
import { Doc, SliceContext, addDays } from './types';

// Itineraries of one slice (ITN-01..ITN-25): days with consecutive numbers and dates, activities
// (official attractions and generic ones), budgets per category and transport costs between cities.
// About a quarter are public, a few are copies of an earlier public one (ITN copy fields).

export interface ItineraryRef {
  id: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  isPublic: boolean;
  doc: Doc;
}

const TRANSPORT_MODES = [
  TransportMode.Train,
  TransportMode.Bus,
  TransportMode.Car,
  TransportMode.Ferry,
  TransportMode.Flight,
];
const BUDGET_CATEGORIES = Object.values(BudgetCategory);

function time(rng: Rng): string {
  return `${String(rng.int(8, 21)).padStart(2, '0')}:${rng.pick(['00', '15', '30', '45'])}`;
}

export function generateItineraries(ctx: SliceContext): ItineraryRef[] {
  const { slice, sizes, ref, owners, today, currency } = ctx;
  const refs: ItineraryRef[] = [];
  if (owners.users.length === 0 || ref.cities.length === 0) return refs;

  const cityById = new Map(ref.cities.map((c) => [c.cityId, c]));
  for (let i = 0; i < sizes.itineraries; i++) {
    const rng = new Rng(`itinerary:${slice}:${i}`);
    const user = rng.pick(owners.users);
    const id = seedId(`itinerary:${slice}:${i}`);
    const primary = rng.pick(ref.cities);
    const secondary = rng.chance(0.25) ? rng.pick(ref.cities) : primary;
    const dayCount = rng.int(2, 7);
    const start = new Date(addDays(today, rng.int(-90, 240)));
    const cityByDay = Array.from({ length: dayCount }, (_, d) =>
      d >= Math.ceil(dayCount / 2) ? secondary : primary,
    );
    const created = addDays(today, -rng.int(1, 200));

    const days = cityByDay.map((city, d) => {
      const attractions = ref.attractions.filter(
        (a) => a.cityId === city.cityId,
      );
      const activities = Array.from({ length: rng.int(1, 4) }, (_, a) => {
        const useAttraction =
          attractions.length > 0 && a === 0 && rng.chance(0.7);
        const cost = rng.chance(0.7) ? rng.int(0, 120) * 100 : undefined;
        return {
          _id: seedId(`activity:${slice}:${i}:${d}:${a}`),
          name: useAttraction
            ? rng.pick(attractions).name
            : rng.pick(ACTIVITY_NAMES),
          description: rng.pick(ACTIVITY_DESCRIPTIONS),
          time: time(rng),
          ...(cost !== undefined ? { cost, currency } : {}),
          images: [],
        };
      }).sort((x, y) => x.time.localeCompare(y.time));
      const categories = rng.sample(BUDGET_CATEGORIES, rng.int(1, 4));
      const local = ref.countryCurrency[city.countryCode];
      const budgets = categories.map((category, b) => ({
        _id: seedId(`budget:${slice}:${i}:${d}:${b}`),
        category,
        amount: rng.int(10, 250) * 100,
        currency: local && rng.chance(0.4) ? local : currency,
        description: '',
      }));
      return {
        _id: seedId(`day:${slice}:${i}:${d}`),
        number: d + 1,
        date: addDays(start, d),
        cityId: city.cityId,
        notes: rng.pick(DAY_NOTES),
        activities,
        budgets,
      };
    });
    const transportCosts: Array<Record<string, unknown>> = [];
    days.forEach((day, d) => {
      if (d > 0 && days[d - 1].cityId !== day.cityId) {
        transportCosts.push({
          _id: seedId(`transport:${slice}:${i}:${d}`),
          dayId: day._id,
          mode: rng.pick(TRANSPORT_MODES),
          fromCityId: days[d - 1].cityId,
          toCityId: day.cityId,
          amount: rng.int(20, 300) * 100,
          currency,
        });
      }
    });

    let title = `${rng.pick(ITINERARY_TITLES)} ${primary.name}`;
    let isPublic = rng.chance(0.25);
    const countryCodes = [
      ...new Set(days.map((d) => cityById.get(d.cityId)!.countryCode)),
    ];
    // A copy of an earlier public itinerary of someone else (ITN copy): private, same days.
    const source = rng.chance(0.05)
      ? refs.filter((r) => r.isPublic && !r.userId.equals(user.id))
      : [];
    let copyFields: Record<string, unknown> = {};
    let finalDays: unknown[] = days;
    let finalCosts: unknown[] = transportCosts;
    let finalCountries = countryCodes;
    let finalStart = start;
    if (source.length > 0) {
      const from = rng.pick(source);
      const author = owners.users.find((u) => u.id.equals(from.userId));
      const src = from.doc;
      title = String(src.title);
      finalStart = src.startDate as Date;
      isPublic = false;
      finalCountries = [...(src.countryCodes as string[])];
      finalDays = (src.days as Array<Record<string, unknown>>).map((d, n) => ({
        ...d,
        _id: seedId(`day:${slice}:${i}:${n}`),
      }));
      finalCosts = [];
      copyFields = {
        originalItineraryId: from.id,
        originalAuthorId: from.userId,
        originalTitle: String(src.title),
        originalAuthorName: author?.name ?? 'Traveller',
      };
    }
    const doc: Doc = {
      _id: id,
      userId: user.id,
      title,
      countryCodes: finalCountries,
      startDate: finalStart,
      visibility: isPublic ? 'public' : 'private',
      originalItineraryId: null,
      originalAuthorId: null,
      days: finalDays,
      transportCosts: finalCosts,
      ...copyFields,
      createdAt: created,
      updatedAt: created,
      __v: 0,
    };
    refs.push({ id, userId: user.id, title, isPublic, doc });
  }
  return refs;
}
