import { BadRequestException } from '@nestjs/common';
import {
  UpdateFlightBookingPassengersDto,
  updateFlightBookingPassengersPipe,
} from './update-flight-booking-passengers.dto';

// PATCH /api/flights/:id/bookings/:bookingId body.
// source: 01-questions.md Q24 ANSWER "moderator 'edit booking details' = names/contact only
//   (passenger names, guest names, contact details); no dates/rooms/seats/flights". A flight booking
//   stores no contact details (FLT-19 "each passenger's full name, date of birth and passport/ID
//   number"), so only the passenger names can change.
// source: Mandatory row 29 FLT-19 "full name" -> the same rules as when booking (1-100 characters,
//   not blank: hold-flight-booking.dto.ts PassengerDto).
// not in source (Q0): any other field is refused with 400 (not silently dropped), so the moderator
//   knows that it was not changed; the body shape { passengers: [{ fullName }] }.

// The route's body has no class type (see the controller), so the global pipe skips it and only
// this pipe validates it.
const validate = (body: unknown) =>
  updateFlightBookingPassengersPipe.transform(body, {
    type: 'body',
    metatype: Object,
  }) as Promise<UpdateFlightBookingPassengersDto>;

async function fieldErrors(body: unknown) {
  try {
    await validate(body);
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse() as {
      fieldErrors: { field: string; messages: string[] }[];
    };
  }
  throw new Error('expected a 400');
}

describe('UpdateFlightBookingPassengersDto (Q24: names only)', () => {
  it('accepts the passenger names', async () => {
    const dto = await validate({
      passengers: [{ fullName: 'Mona Adel' }, { fullName: 'Omar Adel' }],
    });
    expect(dto).toBeInstanceOf(UpdateFlightBookingPassengersDto);
    expect(dto.passengers.map((p) => p.fullName)).toEqual([
      'Mona Adel',
      'Omar Adel',
    ]);
  });

  it('refuses a passenger field other than the name (passport, date of birth)', async () => {
    const res = await fieldErrors({
      passengers: [
        {
          fullName: 'Mona Adel',
          passportNumber: 'A1234567',
          dateOfBirth: '1990-01-01',
        },
      ],
    });
    expect(res.fieldErrors).toEqual([
      {
        field: 'passengers.0.passportNumber',
        messages: ['property passportNumber should not exist'],
      },
      {
        field: 'passengers.0.dateOfBirth',
        messages: ['property dateOfBirth should not exist'],
      },
    ]);
  });

  it('refuses booking fields other than the passengers (seats, flights, cabin)', async () => {
    const res = await fieldErrors({
      passengers: [{ fullName: 'Mona Adel' }],
      seats: 3,
      segments: [],
      cabinClass: 'business',
    });
    expect(res.fieldErrors.map((e) => e.field)).toEqual([
      'seats',
      'segments',
      'cabinClass',
    ]);
  });

  it.each([
    ['blank', '   ', 'fullName must not be blank'],
    ['empty', '', 'fullName must be 1 to 100 characters'],
    ['101 characters', 'a'.repeat(101), 'fullName must be 1 to 100 characters'],
  ])('refuses a %s name', async (_label, fullName, message) => {
    const res = await fieldErrors({ passengers: [{ fullName }] });
    expect(res.fieldErrors).toEqual([
      expect.objectContaining({
        field: 'passengers.0.fullName',
        messages: expect.arrayContaining([message]) as string[],
      }),
    ]);
  });

  it('accepts a 100-character name (boundary)', async () => {
    const dto = await validate({ passengers: [{ fullName: 'a'.repeat(100) }] });
    expect(dto.passengers[0].fullName).toHaveLength(100);
  });

  it('refuses a missing or empty passengers list', async () => {
    expect((await fieldErrors({})).fieldErrors[0].field).toBe('passengers');
    expect((await fieldErrors({ passengers: [] })).fieldErrors[0]).toEqual({
      field: 'passengers',
      messages: ['passengers must contain at least 1 elements'],
    });
  });
});
