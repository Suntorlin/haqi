import unittest

import numpy as np

from dictation import separate_clauses


class TestClauseTiming(unittest.TestCase):
    def test_only_stretches_an_interior_pause(self):
        word = np.full(8000, 0.12, dtype=np.float32)
        pause = np.zeros(4000, dtype=np.float32)
        sentence = np.concatenate([pause, word, pause, -word, pause])
        result = separate_clauses(sentence)
        self.assertEqual(result.size - sentence.size, 2560)
        np.testing.assert_array_equal(result[:12000], sentence[:12000])
        np.testing.assert_array_equal(result[-12000:], sentence[-12000:])
        np.testing.assert_array_equal(result[result != 0], sentence[sentence != 0])

    def test_keeps_word_gaps_and_caps_extra_audio(self):
        word = np.full(3200, 0.2, dtype=np.float32)
        for size in (1600, 9600):
            sentence = np.concatenate([word, np.zeros(size), word])
            np.testing.assert_array_equal(separate_clauses(sentence), sentence)
        for repeats in (15, 74, 75):
            sentence = np.tile(np.concatenate([word, np.zeros(3200)]), repeats)
            result = separate_clauses(sentence)
            self.assertLessEqual(result.size, min(480000, sentence.size + 16000))
            np.testing.assert_array_equal(result[result != 0], sentence[sentence != 0])
