package local.jian.reader;

import static org.junit.Assert.*;
import org.junit.Test;

public class BookFilePolicyTest {
    @Test public void sequentialChunksAreAccepted() { assertTrue(BookFilePolicy.readAllowed(0, 0, 262144)); assertTrue(BookFilePolicy.readAllowed(262144, 262144, 1)); }
    @Test public void callersCannotSeekToOtherContent() { assertFalse(BookFilePolicy.readAllowed(10, 0, 1)); assertFalse(BookFilePolicy.readAllowed(0, -1, 1)); }
    @Test public void chunkAllocationIsBounded() { assertFalse(BookFilePolicy.readAllowed(0, 0, 0)); assertFalse(BookFilePolicy.readAllowed(0, 0, 262145)); assertFalse(BookFilePolicy.readAllowed(0, 0, Integer.MAX_VALUE)); }
    @Test public void aggregateReadAndOverflowAreBounded() { assertFalse(BookFilePolicy.readAllowed(Long.MAX_VALUE, Long.MAX_VALUE, 1)); assertFalse(BookFilePolicy.readAllowed(BookFilePolicy.MAX_INPUT + 1, BookFilePolicy.MAX_INPUT + 1, 1)); }
}
