import { routeHandler } from './_lib/dispatch';
import create from './_handlers/rooms/create';
import join from './_handlers/rooms/join';
import state from './_handlers/rooms/state';
import start from './_handlers/rooms/start';
import leave from './_handlers/rooms/leave';

export default routeHandler({ create, join, state, start, leave });
