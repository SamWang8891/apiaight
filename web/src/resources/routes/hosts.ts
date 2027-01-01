// The hosts a route matches as APISIX compares them, shared by its list's grouping and filter.
import type { Obj } from '../../api/types';
import type { Ctx } from '../ctx';
import { routeHosts } from '../resolve';

/** A route's hosts (its service's when it sets none), each once: in lower case, as APISIX puts its own and the request's (apisix/router.lua 39–42). */
export const matchedHosts = (route: Obj, ctx: Ctx): string[] => [...new Set(routeHosts(route, ctx).hosts.map((host) => host.toLowerCase()))];
