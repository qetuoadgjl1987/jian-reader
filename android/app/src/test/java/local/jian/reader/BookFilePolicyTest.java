package local.jian.reader;

import static org.junit.Assert.*;
import org.junit.Test;

public class BookFilePolicyTest {
    @Test public void largePdfCanCrossOldLimitAndProbeEofAtNewLimit() {
        assertTrue(BookFilePolicy.readAllowed(67108864L, 67108864, 262144));
        assertTrue(BookFilePolicy.readAllowed(268435456L, 268435456, 1));
        assertFalse(BookFilePolicy.readAllowed(268435457L, 268435457, 1));
    }
    @Test public void bridgeOffsetsAcceptBothAndroidIntegerTypesAcrossChunks() {
        Object[] offsets = { Integer.valueOf(0), Integer.valueOf(262144), Long.valueOf(524288) };
        long expected = 0;
        for (Object offset : offsets) {
            assertTrue(BookFilePolicy.readAllowed(expected, offset, BookFilePolicy.CHUNK_SIZE));
            expected += BookFilePolicy.CHUNK_SIZE;
        }
    }
    @Test public void malformedBridgeOffsetsAreNotCoercedOrTruncated() {
        for (Object value : new Object[] { null, "0", false, 0.5, 0.0, 1L << 32 }) {
            assertFalse(BookFilePolicy.readAllowed(0, value, 1));
        }
    }
    @Test public void sequentialChunksAreAccepted() { assertTrue(BookFilePolicy.readAllowed(0, 0, 262144)); assertTrue(BookFilePolicy.readAllowed(262144, 262144, 1)); }
    @Test public void callersCannotSeekToOtherContent() { assertFalse(BookFilePolicy.readAllowed(10, 0, 1)); assertFalse(BookFilePolicy.readAllowed(0, -1, 1)); }
    @Test public void chunkAllocationIsBounded() { assertFalse(BookFilePolicy.readAllowed(0, 0, 0)); assertFalse(BookFilePolicy.readAllowed(0, 0, 262145)); assertFalse(BookFilePolicy.readAllowed(0, 0, Integer.MAX_VALUE)); }
    @Test public void aggregateReadAndOverflowAreBounded() { assertFalse(BookFilePolicy.readAllowed(Long.MAX_VALUE, Long.MAX_VALUE, 1)); assertFalse(BookFilePolicy.readAllowed(BookFilePolicy.MAX_INPUT + 1, BookFilePolicy.MAX_INPUT + 1, 1)); }
}
