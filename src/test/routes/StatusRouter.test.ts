
const expect = require("chai").expect;
const sinon = require("sinon");
const Module = require("module");
const request = require("supertest");
const express = require("express");

describe("Status Router Legacy Routes", function () {
    let statusRouter: any;
    let statusServiceStub: any;
    let submissionServiceStub: any;
    let app: any;
    let previousLoad: any;

    beforeEach(function () {
        // 1. Setup Stubs for Dependencies
        statusServiceStub = {
            getStatusList: sinon.stub().resolves({ result: [], total: 0 }),
            getGraphData: sinon.stub().resolves({})
        };

        submissionServiceStub = {
            getSolutionInfo: sinon.stub().resolves([]),
            getCompileInfo: sinon.stub().resolves([]),
            getRuntimeInfo: sinon.stub().resolves([]),
            getSourceCode: sinon.stub().resolves(""),
            checkPrivilege: sinon.stub().resolves(true)
        };

        const authStub = (req, res, next) => next();
        const loggerStub = {
            logger: () => ({ info: () => { }, error: (msg, e) => console.error(msg, e) })
        };
        const commonStub = {};

        // 2. Intercept Module._load
        previousLoad = (Module as any)._load;
        (Module as any)._load = function (requestStr: string, parent: any, isMain: boolean) {

            if (requestStr.includes("ContestAssistantManager")) return { default: {} };
            if (requestStr.includes("SubmissionViewUseCases")) {
                const mock = { checkSourcePrivilege: sinon.stub().resolves(false) };
                return { ...mock, default: mock };
            }
            if (requestStr.includes("SourcePrivilegeCache")) {
                const mock = { checkPrivilege: sinon.stub().resolves(true) };
                return { ...mock, default: mock };
            }
            if (requestStr.includes("middleware/auth")) return { default: authStub };
            if (requestStr.includes("middleware/admin")) return authStub;
            if (requestStr.includes("logger")) return loggerStub;
            if (requestStr.includes("const_name")) return {};
            if (requestStr.includes("const_var")) return [{}];
            if (requestStr.includes("redis")) return { default: {} };
            if (requestStr.includes("SubmissionService")) {
                return { ...submissionServiceStub, default: submissionServiceStub };
            }

            // Sub-routes
            if (requestStr.includes("./status/")) return [(req, res, next) => next()];

            return previousLoad.apply(this, arguments);
        };

        // 3. Clear cache
        Object.keys(require.cache).forEach(key => {
            if (key.includes("StatusService") || /routes[\\/]status/.test(key) || key.includes("SubmissionService")) {
                delete require.cache[key];
            }
        });

        // Require the service (instance)
        const StatusServiceInstance = require("../../application/services/StatusService").default;

        // Stub the method on the instance
        const getStatusListStub = sinon.stub(StatusServiceInstance, "getStatusList").resolves({ result: [], total: 0 });
        statusServiceStub = { getStatusList: getStatusListStub };

        const routeExport = require("../../interfaces/http/routes/status");

        // Setup Express
        app = express();
        app.use(express.json());
        app.use(express.urlencoded({ extended: true }));
        // Mimic session and params logic if needed, but for now just mount the router
        app.use((req, res, next) => {

            req.session = { user_id: "test", isadmin: false };
            next();
        });

        // The export is [path, auth, router] or object with properties
        // Check export structure: module.exports = ["/status", auth, router];
        const statusPath = routeExport[0];
        const routerCb = routeExport[2];

        app.use(statusPath, routerCb);
    });

    afterEach(function () {
        if (previousLoad) (Module as any)._load = previousLoad;
        sinon.restore();
    });

    it("should handle 5 params (legacy standard)", async function () {
        // /:pid/:uid/:lang/:res/:limit
        await request(app)
            .get("/status/1000/test/1/4/20")
            .expect(200);

        const call = statusServiceStub.getStatusList.lastCall;
        const query = call.args[1];
        const limit = query.limit; // limit is passed either in query object or separate arg depending on get_status impl

        expect(query.problem_id).to.equal(1000);
        expect(query.user_id).to.equal("test");
        expect(query.language).to.equal(1);
        expect(query.result).to.equal(4);
        expect(limit).to.equal(20);
    });

    it("should handle 6 params with contest_id", async function () {
        // /:pid/:uid/:lang/:res/:limit/:contest_id
        await request(app)
            .get("/status/null/null/null/null/0/1001")
            .expect(200);

        const call = statusServiceStub.getStatusList.lastCall;
        const query = call.args[1];

        expect(query.contest_id).to.equal(1001);
        expect(query.sim).to.be.undefined;
    });

    it("should handle 6 params with sim (when param 6 < 1000)", async function () {
        // /:pid/:uid/:lang/:res/:limit/:sim
        // If param 6 is 1 (sim=true) and < 1000, legacy logic might try to match contest_id route first.
        // Legacy contest_id route checks: if (contest_id < 1000) next();
        // So 1 < 1000, call next().
        // Then match sim route.
        await request(app)
            .get("/status/null/null/null/null/0/1")
            .expect(200);

        const call = statusServiceStub.getStatusList.lastCall;
        const query = call.args[1];

        expect(query.contest_id).to.be.undefined;
        expect(query.sim).to.be.true; // !!1
    });

    it("should handle 7 params (cid + sim)", async function () {
        // /:pid/:uid/:lang/:res/:limit/:contest_id/:sim
        await request(app)
            .get("/status/null/null/null/null/0/1001/1")
            .expect(200);

        const call = statusServiceStub.getStatusList.lastCall;
        const query = call.args[1];

        expect(query.contest_id).to.equal(1001);
        expect(query.sim).to.be.true;
    });

    it("contest status filters the problem by contest number (num), not problem_id", async function () {
        // 比赛状态页的问题下拉框传的是题号 num（0 = A）
        for (const url of ["/status/2/2026011779/null/null/0/2328", "/status/2/2026011779/null/null/0/2328/0", "/status/2/2026011779/null/null/0/2328/0/1"]) {
            await request(app).get(url).expect(200);
            const query = statusServiceStub.getStatusList.lastCall.args[1];
            expect(query.contest_id, url).to.equal(2328);
            expect(query.num, url).to.equal(2);
            const pid = Array.isArray(query.problem_id) ? query.problem_id[0] : query.problem_id;
            expect(pid, url).to.be.undefined;
            expect(query.user_id, url).to.equal("2026011779");
        }
        await request(app).get("/status/0/null/null/null/0/2328").expect(200);
        expect(statusServiceStub.getStatusList.lastCall.args[1].num).to.equal(0);
    });

    it("problem-set status (no contest) still filters by problem_id", async function () {
        await request(app).get("/status/1000/null/null/null/0/1").expect(200);
        const query = statusServiceStub.getStatusList.lastCall.args[1];
        expect(query.problem_id).to.equal(1000);
        expect(query.num).to.be.undefined;
        await request(app).get("/status/1000/null/null/null/0/0/1").expect(200);
        const q2 = statusServiceStub.getStatusList.lastCall.args[1];
        expect(q2.problem_id[0]).to.equal(1000);
        expect(q2.num).to.be.undefined;
    });

    it("should handle the user reported failing case (7 params with 0s)", async function () {
        // /api/status/null/2016011253/null/null/0/0/0
        const res = await request(app)
            .get("/status/null/2016011253/null/null/0/0/0");


        expect(res.status).to.equal(200);

        const call = statusServiceStub.getStatusList.lastCall;
        const query = call.args[1];

        expect(query.user_id).to.equal("2016011253");
        expect(query.sim).to.be.false;
        expect(Array.isArray(query.problem_id)).to.be.true;
        expect(query.problem_id[0]).to.be.undefined;
    });

    it("should return source code in /solution endpoint", async function () {
        const sid = 3885859;
        const mockSolutionInfo = [{
            user_id: "test",
            language: 21,
            time: 1,
            memory: 1536,
            share: 1
        }];

        submissionServiceStub.getSolutionInfo.resolves(mockSolutionInfo);
        submissionServiceStub.getSourceCode.resolves("int main() { return 0; }");

        const res = await request(app)
            .get(`/status/solution?sid=${sid}`)
            .expect(200);

        expect(res.body.status).to.equal("OK");
        expect(res.body.data.solution_id).to.equal(sid);
        expect(res.body.data.source).to.equal("int main() { return 0; }");
    });
});
