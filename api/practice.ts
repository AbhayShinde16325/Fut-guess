import { routeHandler } from './_lib/dispatch';
import createNew from './_handlers/practice/new';
import guess from './_handlers/practice/guess';

export default routeHandler({ new: createNew, guess });
