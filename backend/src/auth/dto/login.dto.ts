import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

// Area: Auth & Accounts
// Used by: POST /api/auth/login (body), openapi.yaml "LoginRequest"
// Requirements: ACC-04, ACC-05
//
// The password rules (ACC-01) are not checked here: a wrong password gets the generic 401, and
// accounts created before a rule change must still be able to log in.
// The email format is not checked either (ACC-04, Q31): a malformed email matches no account and
// gets the same generic 401 "Invalid email or password". It must still be a string, so a JSON
// object such as {"$ne": null} never reaches the MongoDB query.

const trimAndLowercase = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class LoginDto {
  @Transform(trimAndLowercase)
  @IsString({ message: 'Email is required' })
  email: string;

  @IsString({ message: 'Password is required' })
  @IsNotEmpty({ message: 'Password is required' })
  password: string;
}
