import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, type StartedTestContainer } from "testcontainers";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

let container: StartedPostgreSqlContainer;
let redisContainer: StartedTestContainer;

export async function setup() {
  console.log("Starting Postgres container...");
  container = await new PostgreSqlContainer("postgres:18.3").start();

  console.log("Starting Redis container...");
  redisContainer = await new GenericContainer("redis:8.2").withExposedPorts(6379).start();

  const connectionUri = container.getConnectionUri();

  // Set env BEFORE any app module gets imported by tests
  process.env.DATABASE_URL = connectionUri;
  process.env.REDIS_URL = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;

  // Also set anything else config/env.ts requires, so its validation passes
  process.env.PAYSTACK_SECRET_KEY = "test_secret";
  process.env.JWT_ACCESS_SECRET = "test_access";
  process.env.JWT_REFRESH_SECRET = "test_refresh";
  process.env.RESEND_API_KEY = "test_resend";
  process.env.TEST_EMAIL = "test@example.com";
  process.env.ALLOWED_ORIGIN = "http://localhost:3000";
  process.env.NODE_ENV = "test";

  // Run migrations against the fresh container
  console.log("Running migrations...");
  const pool = new Pool({ connectionString: connectionUri });
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: "./drizzle" });
  await pool.end();

  console.log("Test infrastructure ready.");
}

export async function teardown() {
  console.log("Stopping containers...");
  // Optional chaining: if setup() threw partway, these may be undefined and we
  // don't want the teardown error to mask the real one.
  await redisContainer?.stop();
  await container?.stop();
}
