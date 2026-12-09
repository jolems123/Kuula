import test from "node:test";
import assert from "node:assert/strict";
import {sandboxUrl} from "./tibapay-sandbox-config.js";
test("sandbox configuration rejects production, application database, remote and tunneled query URLs",()=>{
 const env={TIBAPAY_SANDBOX_DB_ENABLED:"true",TIBAPAY_SANDBOX_DATABASE_URL:"postgresql://sandbox@127.0.0.1:5432/tibapay_lifecycle_sandbox"};
 assert.equal(sandboxUrl(env),env.TIBAPAY_SANDBOX_DATABASE_URL);
 for(const bad of [{...env,NODE_ENV:"production"},{...env,TIBAPAY_SANDBOX_DB_ENABLED:"false"},{...env,DATABASE_URL:env.TIBAPAY_SANDBOX_DATABASE_URL},{...env,TIBAPAY_SANDBOX_DATABASE_URL:"postgresql://sandbox@db.example.com/tibapay_lifecycle_sandbox"},{...env,TIBAPAY_SANDBOX_DATABASE_URL:env.TIBAPAY_SANDBOX_DATABASE_URL+"?host=other"},{...env,TIBAPAY_SANDBOX_DATABASE_URL:"postgresql://sandbox@localhost/kuula"}])assert.throws(()=>sandboxUrl(bad));
});
