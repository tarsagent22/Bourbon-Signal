import { NextRequest, NextResponse } from "next/server";
import { coverageDatabase } from "@/lib/owner-workspace";
import { auth } from "@clerk/nextjs/server";
import {
  CoverageRequestValidationError,
  normalizeCoverageRequestTarget,
} from "@/lib/coverage-request";
import { inspectCoverageRequestStoreAliasPayload } from "@/lib/coverage-location-aliases";
import {
  CoverageRequestRateLimitError,
  getCoverageRequestRepository,
} from "@/lib/coverage-request-repository";
import { readCurrentCoverageRequestContext } from "@/lib/coverage-server";

async function authenticatedUserId() {
  const { userId } = await auth();
  return userId;
}

export async function GET() {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const requests = await getCoverageRequestRepository().listForUser(userId);
    const reviews = await coverageDatabase().query(`
      SELECT review.request_id, review.member_update, review.updated_at,
        EXISTS (
          SELECT 1 FROM owner_workspace_audit audit
          WHERE audit.target_id = review.request_id AND audit.action = 'coverage_review'
            AND audit.details->'memberUpdatePublishedAt' = to_jsonb(EXTRACT(EPOCH FROM review.updated_at))
        ) AS should_notify
      FROM coverage_request_reviews review
      JOIN coverage_requests request ON request.id=review.request_id
      WHERE request.user_id=$1
    `, [userId]) as Array<{request_id:string;member_update:string;updated_at:string;should_notify:boolean}>;
    const updates = new Map(reviews.map(r=>[r.request_id,r]));
    const memberRequests = requests.map(request => {
      const review = updates.get(request.id);
      const memberUpdate = review?.member_update || null;
      const reviewUpdatedAt = memberUpdate && review?.updated_at ? new Date(review.updated_at).toISOString() : null;
      return {
        ...request,
        memberUpdate,
        memberUpdateAt: review?.should_notify ? reviewUpdatedAt : null,
        updatedAt: reviewUpdatedAt && Date.parse(reviewUpdatedAt) > Date.parse(request.updatedAt)
          ? reviewUpdatedAt : request.updatedAt,
      };
    });
    return NextResponse.json({ contractVersion: "bourbon-signal/member-coverage-requests@1", requests: memberRequests }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Coverage requests are temporarily unavailable." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "A coverage request is required." }, { status: 400 });

  try {
    const stateCode = typeof body.stateCode === "string" ? body.stateCode.trim().toUpperCase() : "";
    const storeId = typeof body.storeId === "string" ? body.storeId.trim() : "";
    const inspection = inspectCoverageRequestStoreAliasPayload({
      ...body,
      stateCode,
      targetType: body.targetType,
      storeId,
    });
    if (inspection.status === "conflict") {
      throw new CoverageRequestValidationError("Coverage request details conflict with the selected store.");
    }
    const resolvedStoreId = inspection.status === "matched" ? inspection.alias.storeId : storeId;
    const context = await readCurrentCoverageRequestContext(stateCode, resolvedStoreId);
    const target = normalizeCoverageRequestTarget({ ...body, storeId: resolvedStoreId }, {
      baselineCoverageFingerprint: context.state?.fingerprint || "",
      matchedStore: context.matchedStore,
    });
    const saved = await getCoverageRequestRepository().upsertForUser(userId, {
      ...target,
      legacyCanonicalTargetKeys: inspection.status === "matched" ? inspection.alias.legacyCanonicalTargetKeys : undefined,
    });
    return NextResponse.json({
      contractVersion: "bourbon-signal/member-coverage-requests@1",
      request: saved,
    }, {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof CoverageRequestValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof CoverageRequestRateLimitError) {
      return NextResponse.json({ error: error.message }, { status: 429 });
    }
    return NextResponse.json({ error: "Coverage request storage is temporarily unavailable." }, { status: 503 });
  }
}
