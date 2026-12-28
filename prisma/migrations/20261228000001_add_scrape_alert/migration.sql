CREATE TABLE "ScrapeAlert" (
    "id"         SERIAL PRIMARY KEY,
    "source"     TEXT NOT NULL,
    "date"       TEXT NOT NULL,
    "token"      TEXT NOT NULL,
    "failures"   INTEGER NOT NULL DEFAULT 0,
    "lastReason" TEXT NOT NULL DEFAULT '',
    "sentAt"     TIMESTAMP(3),
    "filledAt"   TIMESTAMP(3),
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "ScrapeAlert_token_key" ON "ScrapeAlert"("token");
CREATE UNIQUE INDEX "ScrapeAlert_source_date_key" ON "ScrapeAlert"("source", "date");
