SELECT 'CREATE DATABASE gibe_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'gibe_test')\gexec
