import { SetMetadata } from '@nestjs/common';

/** Routes annotated with this decorator bypass {@link AppVersionGuard}. */
export const SKIP_APP_VERSION_CHECK_KEY = 'skipAppVersionCheck';

export const SkipAppVersionCheck = () =>
  SetMetadata(SKIP_APP_VERSION_CHECK_KEY, true);
