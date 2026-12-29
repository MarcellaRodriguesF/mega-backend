/** Estado do processo da API, consultado pelo healthcheck de prontidão. */
let shuttingDown = false;

export function markShuttingDown() {
  shuttingDown = true;
}

export function isShuttingDown() {
  return shuttingDown;
}
