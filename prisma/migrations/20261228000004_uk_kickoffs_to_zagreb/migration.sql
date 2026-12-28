-- FreeTips, FootballPark and FootballSuper stored the UK clock time; every other source stores Zagreb time (UK + 1 h).
-- Tips typed in by hand (entry IS NOT NULL) already carry Zagreb time.
UPDATE "FtTip" SET kickoff = to_char(kickoff::time + interval '1 hour', 'HH24:MI')
WHERE entry IS NULL AND kickoff ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$';

UPDATE "ExtTip" SET kickoff = to_char(kickoff::time + interval '1 hour', 'HH24:MI')
WHERE entry IS NULL AND source IN ('FOOTBALLPARK', 'FOOTBALLSUPER') AND kickoff ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$';
