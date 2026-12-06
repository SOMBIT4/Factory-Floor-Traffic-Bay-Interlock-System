-- Executed by the official postgres image ONLY when the data volume is initialised for the
-- first time (empty data directory). It is NOT re-run on an existing volume; see README
-- "Test database" for the manual fallback command.
--
-- Creates the isolated integration-test database next to the development database.
-- Integration tests must only ever target this database (they verify the name first).
CREATE DATABASE factory_traffic_test;
