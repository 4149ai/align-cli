// The repository kind: parts are paths from the repository's root. Its overlap is overlap.ts's and its
// places are paths.ts's, unchanged; this file only puts them behind the one shape every kind has.
import { overlappingPaths } from '../overlap.js';
import { pathPlaces, sameAddress } from '../paths.js';
import { placePath, pattern } from '../validate.js';
export const REPOSITORY = {
    partProblem: (part, inPlace) => (inPlace ? placePath : pattern)(part),
    overlap: overlappingPaths,
    placesOf: pathPlaces,
    sameAddress,
};
