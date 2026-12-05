// Unit test of the PATCH /api/reviews/:id body limits (HTL-23, Mandatory row 54): "one rating (1-5)
// and an optional review (max 1000 characters)".
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateReviewDto } from './update-review.dto';

const errorsOf = (body: object) =>
  validate(plainToInstance(UpdateReviewDto, body));

describe('UpdateReviewDto (HTL-23)', () => {
  it('accepts a text of exactly 1000 characters', async () => {
    expect(await errorsOf({ text: 'x'.repeat(1000) })).toHaveLength(0);
  });

  it('refuses a text of 1001 characters on the text field', async () => {
    const errors = await errorsOf({ text: 'x'.repeat(1001) });
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('text');
    expect(errors[0].constraints).toHaveProperty('maxLength');
  });

  it.each([1, 5])('accepts the rating %i', async (rating) => {
    expect(await errorsOf({ rating })).toHaveLength(0);
  });

  it.each([0, 6, 1.5])('refuses the rating %p', async (rating) => {
    const errors = await errorsOf({ rating });
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('rating');
  });
});
