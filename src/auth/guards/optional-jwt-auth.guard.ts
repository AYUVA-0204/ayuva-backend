import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Open to everyone; `@CurrentUser()` is set when a valid sign-in comes with the request. */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  handleRequest<TUser>(_err: unknown, user: TUser | false): TUser {
    return (user || undefined) as TUser;
  }
}
