import * as env from '$app/env/private';
import { db } from './db';
import { savePlacePhoto } from './place-photos';
import { googlePhotosPicker } from './google-photos-picker';

export const googlePhotos = googlePhotosPicker({
  db,
  clientId: env.GOOGLE_PHOTOS_CLIENT_ID,
  clientSecret: env.GOOGLE_PHOTOS_CLIENT_SECRET,
  canImport: (userId, tripId) =>
    !!db.prepare('SELECT 1 FROM members WHERE trip_id=? AND user_id=?').get(tripId, userId),
  save: async (tripId, bytes, sourceId, mime) =>
    !!(await savePlacePhoto(
      tripId,
      new File(
        [new Uint8Array(bytes)],
        mime.startsWith('video/') ? 'google-video.mp4' : 'google-photo.jpg',
        { type: mime }
      ),
      sourceId
    ))
});
