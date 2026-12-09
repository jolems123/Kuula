import {Prisma} from "@prisma/client";
import {AppError} from "../middleware/error-handler.js";
import {opaqueReference} from "./tibapay-intake.js";
export async function lockPartnerBill(tx:Prisma.TransactionClient,billRef:string){
 await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"tibapay:bill:"+billRef},0))::text`);
}
export function parseBillClosure(body:Record<string,unknown>){
 const billRef=opaqueReference(body.billRef),hospitalRef=opaqueReference(body.hospitalRef),requestRef=opaqueReference(body.requestRef),amount=body.amount;
 if(typeof amount!=="number"||!Number.isSafeInteger(amount)||amount<20000||amount>2000000)throw new AppError("Invalid bill closure amount",400);
 const expectedIntakeId=body.expectedIntakeId===null?null:opaqueReference(body.expectedIntakeId);
 if(expectedIntakeId!==null&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expectedIntakeId))throw new AppError("Invalid intake reference",400);
 return {billRef,hospitalRef,requestRef,amount,expectedIntakeId};
}
export function matchesClosure(row:{hospitalRef:string;amount:bigint;requestRef:string;intakeId:string|null},input:ReturnType<typeof parseBillClosure>){
 return row.hospitalRef===input.hospitalRef&&row.amount===BigInt(input.amount)&&row.requestRef===input.requestRef&&(!input.expectedIntakeId||row.intakeId===input.expectedIntakeId);
}
