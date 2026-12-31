import { TestEnvironment } from "jest-environment-jsdom";

/**
 * jsdom plus a `setTimeZone(zone)` global. Tests see a copy of `process.env`,
 * so only the environment, which runs outside the sandbox, can really change
 * the zone `Date` uses. Opt in with a docblock:
 * `@jest-environment ./jest.timezone-environment.mjs`.
 */
export default class TimeZoneEnvironment extends TestEnvironment {
    async setup() {
        await super.setup();
        this.originalTimeZone = process.env.TZ;
        this.global.setTimeZone = (zone) => {
            process.env.TZ = zone;
        };
    }

    async teardown() {
        process.env.TZ = this.originalTimeZone ?? "UTC";
        await super.teardown();
    }
}
