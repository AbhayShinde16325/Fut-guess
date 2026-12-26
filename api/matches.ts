import { routeHandler } from './_lib/dispatch';
import submit from './_handlers/matches/submit';
import timeout from './_handlers/matches/timeout';
import rematchRequest from './_handlers/matches/rematch-request';
import rematchAccept from './_handlers/matches/rematch-accept';
import imageFailure from './_handlers/matches/image-failure';

export default routeHandler({
  submit,
  timeout,
  'rematch-request': rematchRequest,
  'rematch-accept': rematchAccept,
  'image-failure': imageFailure,
});
