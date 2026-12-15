CREATE TABLE "debug_login_routes" (
    "code_digest" TEXT NOT NULL,
    "config_url" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "debug_login_routes_pkey" PRIMARY KEY ("code_digest")
);

CREATE INDEX "debug_login_routes_expires_at_idx" ON "debug_login_routes"("expires_at");
