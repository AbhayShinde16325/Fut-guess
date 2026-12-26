import { routeHandler } from './_lib/dispatch.js';
import submit from './_handlers/matches/submit.js';
import timeout from './_handlers/matches/timeout.js';
import rematchRequest from './_handlers/matches/rematch-request.js';
import rematchAccept from './_handlers/matches/rematch-accept.js';
import imageFailure from './_handlers/matches/image-failure.js';

export default routeHandler({
  submit,
  timeout,
  'rematch-request': rematchRequest,
  'rematch-accept': rematchAccept,
  'image-failure': imageFailure,
});
