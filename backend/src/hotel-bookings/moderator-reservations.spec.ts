import {
  disallowedGuestFields,
  reservationsCsv,
} from './moderator-reservations';

// HTL-22 (Mandatory row 53) + Q21 ANSWER "view + export passenger list" + Q24 ANSWER "names/contact
// only". The CSV columns and the list of editable fields are not in source (Q0): same approach as
// the FLT-29 passenger CSV (flights.service.ts exportPassengers).

describe('hotel reservations CSV (Q21 export, columns not in source (Q0))', () => {
  it('writes the header and one line per reservation, rooms separated by "; "', () => {
    expect(
      reservationsCsv([
        {
          reference: 'ABC123',
          guest: { name: 'Mona Ali', email: 'mona@example.com', phone: null },
          rooms: [{ roomNumber: '101' }, { roomNumber: '102' }],
          checkIn: '2027-04-10',
          checkOut: '2027-04-12',
          status: 'confirmed',
        },
      ]),
    ).toBe(
      'reference,guestName,guestEmail,guestPhone,rooms,checkIn,checkOut,status\n' +
        'ABC123,Mona Ali,mona@example.com,,101; 102,2027-04-10,2027-04-12,confirmed\n',
    );
  });

  it('an empty list gives only the header', () => {
    expect(reservationsCsv([])).toBe(
      'reference,guestName,guestEmail,guestPhone,rooms,checkIn,checkOut,status\n',
    );
  });

  it('quotes cells with a comma or a quote', () => {
    expect(
      reservationsCsv([
        {
          reference: null,
          guest: {
            name: 'Ali, "Jr"',
            email: 'a@example.com',
            phone: '+20 100',
          },
          rooms: [{ roomNumber: '7' }],
          checkIn: '2027-01-01',
          checkOut: '2027-01-02',
          status: 'completed',
        },
      ]).split('\n')[1],
    ).toBe(
      ',"Ali, ""Jr""",a@example.com,+20 100,7,2027-01-01,2027-01-02,completed',
    );
  });
});

describe('guest detail edit accepts only the guest name and contact (Q24)', () => {
  it('names every sent field other than guestName, guestEmail, guestPhone', () => {
    expect(
      disallowedGuestFields({
        guestName: 'A',
        checkIn: '2027-01-01',
        rooms: [],
        status: 'cancelled',
      }),
    ).toEqual(['checkIn', 'rooms', 'status']);
  });

  it('accepts the three guest fields', () => {
    expect(
      disallowedGuestFields({
        guestName: 'A',
        guestEmail: 'a@example.com',
        guestPhone: '+201001234567',
      }),
    ).toEqual([]);
  });

  it('a body that is not an object has no disallowed fields (the DTO answers it)', () => {
    expect(disallowedGuestFields(undefined)).toEqual([]);
  });
});
