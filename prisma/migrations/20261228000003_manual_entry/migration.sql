-- entry: NULL = scraper, 'MANUAL' = typed in before kickoff, 'MANUAL_LATE' = typed in after it
ALTER TABLE "BetDouble" ADD COLUMN "entry" TEXT;
ALTER TABLE "FstTip" ADD COLUMN "entry" TEXT, ADD COLUMN "movedTo" TIMESTAMP(3);
ALTER TABLE "FtTip" ADD COLUMN "entry" TEXT, ADD COLUMN "movedTo" TIMESTAMP(3);
ALTER TABLE "ExtTip" ADD COLUMN "entry" TEXT, ADD COLUMN "movedTo" TIMESTAMP(3);

-- "Worthing to Win / vs Aldershot" was stored with the sides swapped (the parser only knew "at <home team>")
UPDATE "FstTip" SET "homeTeam" = 'Worthing', "awayTeam" = 'Aldershot', "market" = 'Home'
WHERE "date" = '2026-12-28' AND "homeTeam" = 'vs Aldershot' AND "awayTeam" = 'Worthing' AND "status" = 'PENDING';
