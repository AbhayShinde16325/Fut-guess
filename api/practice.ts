import { routeHandler } from './_lib/dispatch.js';
import createNew from './_handlers/practice/new.js';
import guess from './_handlers/practice/guess.js';

export default routeHandler({ new: createNew, guess });
