import { createApp } from './app';
import { config, GAME_TITLE } from './config';

const app = createApp();
app.listen(config.port, () => {
  console.log(`${GAME_TITLE} server: http://localhost:${config.port}`);
});
